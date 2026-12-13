use crate::control::actions::ControlPlane;
use crate::types::{
    BatteryInfo, DevToolInfo, DiskInfo, LatencyTarget, ProcessInfo, SocketsPayload, SystemStats,
    TrafficSummary, WsEvent,
};
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    response::IntoResponse,
};
use futures::{sink::SinkExt, stream::StreamExt, Sink};
use std::sync::Arc;
use tokio::sync::{broadcast, RwLock};

#[derive(Clone)]
pub struct AppState {
    pub tx: broadcast::Sender<WsEvent>,
    pub control: Arc<ControlPlane>,
    pub latest_traffic: Arc<RwLock<Option<TrafficSummary>>>,
    pub latest_sockets: Arc<RwLock<Option<SocketsPayload>>>,
    pub latest_latency: Arc<RwLock<Vec<LatencyTarget>>>,
    pub latest_stats: Arc<RwLock<Option<SystemStats>>>,
    pub latest_processes: Arc<RwLock<Vec<ProcessInfo>>>,
    pub latest_disks: Arc<RwLock<Vec<DiskInfo>>>,
    pub latest_battery: Arc<RwLock<Option<BatteryInfo>>>,
    pub latest_dev_tools: Arc<RwLock<Vec<DevToolInfo>>>,
}

pub async fn ws_handler(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(socket: WebSocket, state: AppState) {
    let (mut sender, mut receiver) = socket.split();
    let rx = state.tx.subscribe();

    // Send initial snapshots immediately on connect
    if let Some(stats) = state.latest_stats.read().await.clone() {
        if let Ok(msg) = serde_json::to_string(&WsEvent::SystemStatsUpdate(stats)) {
            let _ = sender.send(Message::Text(msg)).await;
        }
    }
    if let Some(traffic) = state.latest_traffic.read().await.clone() {
        if let Ok(msg) = serde_json::to_string(&WsEvent::TrafficUpdate(traffic)) {
            let _ = sender.send(Message::Text(msg)).await;
        }
    }
    if let Some(sockets) = state.latest_sockets.read().await.clone() {
        if let Ok(msg) = serde_json::to_string(&WsEvent::SocketsUpdate(sockets)) {
            let _ = sender.send(Message::Text(msg)).await;
        }
    }
    let latency = state.latest_latency.read().await.clone();
    if !latency.is_empty() {
        if let Ok(msg) = serde_json::to_string(&WsEvent::LatencyUpdate(latency)) {
            let _ = sender.send(Message::Text(msg)).await;
        }
    }
    let processes = state.latest_processes.read().await.clone();
    if !processes.is_empty() {
        if let Ok(msg) = serde_json::to_string(&WsEvent::ProcessesUpdate(processes)) {
            let _ = sender.send(Message::Text(msg)).await;
        }
    }
    let disks = state.latest_disks.read().await.clone();
    if !disks.is_empty() {
        if let Ok(msg) = serde_json::to_string(&WsEvent::DisksUpdate(disks)) {
            let _ = sender.send(Message::Text(msg)).await;
        }
    }
    if let Some(batt) = state.latest_battery.read().await.clone() {
        if let Ok(msg) = serde_json::to_string(&WsEvent::BatteryUpdate(Some(batt))) {
            let _ = sender.send(Message::Text(msg)).await;
        }
    }
    let dev_tools = state.latest_dev_tools.read().await.clone();
    if !dev_tools.is_empty() {
        if let Ok(msg) = serde_json::to_string(&WsEvent::DevToolsUpdate(dev_tools)) {
            let _ = sender.send(Message::Text(msg)).await;
        }
    }

    // Forward broadcast messages to this client
    let send_task = tokio::spawn(pump_events(rx, sender));

    // Handle incoming client messages (e.g. ping/pong or client queries)
    let recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            if let Message::Close(_) = msg {
                break;
            }
        }
    });

    // Wait until either direction closes
    tokio::select! {
        _ = send_task => {},
        _ = recv_task => {},
    }
}

/// Streams broadcast events into one websocket client until the hub closes or
/// the socket fails.
///
/// A slow client is reported by the broadcast channel as `Lagged`; that must
/// not end the stream, otherwise the socket stays open while silently
/// delivering nothing for the rest of the session. Only a closed hub or a
/// failed write ends the pump.
async fn pump_events<S>(mut rx: broadcast::Receiver<WsEvent>, mut sink: S)
where
    S: Sink<Message> + Unpin,
{
    loop {
        match rx.recv().await {
            Ok(event) => {
                if let Ok(msg) = serde_json::to_string(&event) {
                    if sink.send(Message::Text(msg)).await.is_err() {
                        break;
                    }
                }
            }
            Err(broadcast::error::RecvError::Lagged(skipped)) => {
                tracing::warn!(
                    skipped,
                    "websocket client lagged behind the telemetry stream; skipping missed events"
                );
            }
            Err(broadcast::error::RecvError::Closed) => break,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::pin::Pin;
    use std::task::{Context, Poll};

    #[derive(Default)]
    struct CollectSink(Vec<String>);

    impl Sink<Message> for CollectSink {
        type Error = std::io::Error;

        fn poll_ready(
            self: Pin<&mut Self>,
            _cx: &mut Context<'_>,
        ) -> Poll<Result<(), Self::Error>> {
            Poll::Ready(Ok(()))
        }

        fn start_send(mut self: Pin<&mut Self>, item: Message) -> Result<(), Self::Error> {
            if let Message::Text(text) = item {
                self.0.push(text);
            }
            Ok(())
        }

        fn poll_flush(
            self: Pin<&mut Self>,
            _cx: &mut Context<'_>,
        ) -> Poll<Result<(), Self::Error>> {
            Poll::Ready(Ok(()))
        }

        fn poll_close(
            self: Pin<&mut Self>,
            _cx: &mut Context<'_>,
        ) -> Poll<Result<(), Self::Error>> {
            Poll::Ready(Ok(()))
        }
    }

    #[tokio::test]
    async fn a_lagging_client_skips_missed_events_instead_of_going_silent() {
        let (tx, rx) = broadcast::channel(2);
        for _ in 0..5 {
            let _ = tx.send(WsEvent::LatencyUpdate(Vec::new()));
        }
        drop(tx);

        let mut sink = CollectSink::default();
        pump_events(rx, &mut sink).await;

        assert_eq!(
            sink.0.len(),
            2,
            "a lagged receiver must keep receiving the buffered events"
        );
    }

    #[tokio::test]
    async fn a_closed_hub_ends_the_pump() {
        let (tx, rx) = broadcast::channel(2);
        let _ = tx.send(WsEvent::LatencyUpdate(Vec::new()));
        drop(tx);

        let mut sink = CollectSink::default();
        pump_events(rx, &mut sink).await;

        assert_eq!(sink.0.len(), 1);
    }
}

// [CORE-1] Tauri 빌드 준비. 창이 부를 수 있는 앱 명령을 목록으로 정한다(R3 — 목록 밖 명령은 capability가 허용하지 않으면 거부).
// [APP-1] flow_detail(상세 — X1)을 더했다.
// [CORE-5] set_paused·paused를 더했다(기록 멈춤 — V1: 목록과 capability 둘 다에 있어야 불린다).
// [NET-6] conns_since(연결 칸 — main만, net6-cases V2)를 더했다.
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["proxy_state", "flows_since", "set_paused", "paused", "flow_detail", "collector_state", "conns_since"])),
    )
    .expect("tauri-build 실패");
}

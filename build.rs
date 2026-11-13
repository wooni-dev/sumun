// [CORE-1] Tauri 빌드 준비. 창이 부를 수 있는 앱 명령을 목록으로 정한다(R3 — 목록 밖 명령은 capability가 허용하지 않으면 거부).
fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["proxy_state", "flows_since"])),
    )
    .expect("tauri-build 실패");
}

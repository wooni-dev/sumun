//! [NET-5b] SCM 서비스 보안 설명자 스스로 확인(OS를 부르지 않는다 — 실제 SCM 호출은 `svc_query_win`).
//! 사례 docs/ai/net5b-cases.md S1~S24, net3f-cases F21. 결정 D-S1~D-S9.
//! - 남(SY·BA 밖 — 서비스 자신 포함)에게는 읽기 계열 CC·LC·SW·LO·RC만(D-S1 (나)). 설정 바꾸기·DACL·주인·지우기뿐 아니라
//!   시작·멈춤·정지·사용자 정의 제어, 모르는 비트도 거부(D-S6 (가)). OWNER RIGHTS는 주인 확인으로 갈음한다.
//! - 주인은 SY·BA만(D-S2 (가)). 주인 없음·DACL 없음·NULL DACL 거부, 빈 DACL 허용(S8).
//! - 서비스 권한표는 키 권한표와 비트 뜻이 같은 글자 표를 쓰되 일반 권한 매핑만 서비스 것으로(K8·K9). 거부 ACE는 막아 준 것으로
//!   치지 않고, 조건·객체·상속 전용 ACE도 같은 규칙(S5·S6·S9 — 키 판정 파서를 그대로 씀).
//! - 해석과 비트별 자기 시험 둘 다(D-S3 (다)). 자기 시험은 비트 하나씩 열고 바로 닫는다(최대 권한 요청을 쓰지 않음 — K6).
//! - 못 읽음은 틀림과 같이 세션을 시작하지 않되 번호를 따로(D-S7·D-S8). 흉내 중인 스레드에서는 SCM을 부르지 않는다(S16).
use crate::core::key_acl::{parse_with, Probe, BA, OW, SY};
use crate::core::service::SERVICE_NAME;
use crate::core::trace_record::{Store, Value};

/// 서비스 SD가 틀림(SY·BA 밖에 읽기 계열 밖 권한, 주인이 SY·BA 아님 등 — D-S7)
pub const CODE_SVC_UNSAFE: u32 = 0x2000_0006;
/// 서비스 SD를 확인하지 못함(SCM 연결·열기·질의 실패, 서비스 없음, 흉내 중 — D-S8)
pub const CODE_SVC_UNVERIFIED: u32 = 0x2000_0007;
/// 서비스 읽기 계열: CC·LC·SW·LO·RC(= 서비스 GENERIC_READ)
pub const SERVICE_READ: u32 = 0x0002_008D;
/// 자기 시험으로 하나씩 열어 볼 권한 비트(CC·DC·LC·SW·RP·WP·DT·LO·CR·SD·RC·WD·WO)
pub const PROBE_BITS: [u32; 13] = [0x1, 0x2, 0x4, 0x8, 0x10, 0x20, 0x40, 0x80, 0x100, 0x1_0000, 0x2_0000, 0x4_0000, 0x8_0000];
/// 보안 설명자 질의 횟수 상한(122 되풀이 — S12)
pub const SD_TRIES: usize = 3;
/// 보안 설명자 버퍼 상한
pub const MAX_SD: u32 = 64 * 1024;
/// 첫 질의 버퍼 크기
pub const FIRST_CAP: u32 = 4096;
/// 흉내 중이라 확인하지 않음(ERROR_BAD_IMPERSONATION_LEVEL)
pub const ERROR_IMPERSONATING: u32 = 1346;

const READ_CONTROL: u32 = 0x2_0000;
const ERROR_SERVICE_DOES_NOT_EXIST: u32 = 1060;
const ERROR_INSUFFICIENT_BUFFER: u32 = 122;

/// 일반 권한 → 서비스 권한(GENERIC_READ 0x2008D·WRITE 0x20002·EXECUTE 0x20170·ALL 0xF01FF). 그 밖 비트는 그대로(모르면 위험 — D-S6)
fn service_generic(raw: u32) -> u32 {
    let mut m = raw & 0x0FFF_FFFF;
    if raw & 0x8000_0000 != 0 {
        m |= SERVICE_READ;
    }
    if raw & 0x4000_0000 != 0 {
        m |= 0x0002_0002;
    }
    if raw & 0x2000_0000 != 0 {
        m |= 0x0002_0170;
    }
    if raw & 0x1000_0000 != 0 {
        m |= 0x000F_01FF;
    }
    m & !0x1000_0000
}

/// 서비스 SD 글자(주인·DACL)를 판정한다
pub fn judge_service_sddl(sddl: &str) -> Result<(), &'static str> {
    let p = parse_with(sddl, service_generic)?;
    if p.owner != SY && p.owner != BA {
        return Err("주인이 SY·BA가 아님");
    }
    for a in p.aces.iter().filter(|a| a.allow) {
        let free = a.sid == SY || a.sid == BA || a.sid == OW;
        if !free && a.mask & !SERVICE_READ != 0 {
            return Err("SY·BA 밖에 읽기 계열 밖 권한");
        }
    }
    Ok(())
}

/// 서비스 자신이 자기 서비스에서 받는 권한(비트별 열기 결과)을 판정한다
pub fn judge_service_granted(granted: u32) -> Result<(), &'static str> {
    if granted & !SERVICE_READ != 0 {
        return Err("받은 권한에 읽기 계열 밖 비트");
    }
    Ok(())
}

/// 본 결과 → 시작 못함 번호
pub fn judge_service(p: &Probe) -> Result<(), u32> {
    match p {
        Probe::Missing | Probe::Unreadable(_) => Err(CODE_SVC_UNVERIFIED),
        Probe::Seen { sddl, granted } => {
            if judge_service_sddl(sddl).is_err() || judge_service_granted(*granted).is_err() {
                Err(CODE_SVC_UNSAFE)
            } else {
                Ok(())
            }
        }
    }
}

/// SCM 호출(실제는 `svc_query_win::WinScm`). 핸들은 정수
pub trait ScmOs: Send {
    /// 이 스레드가 남을 흉내 내는 중인가
    fn impersonating(&mut self) -> bool;
    /// 이 PC의 SCM에 연결(SC_MANAGER_CONNECT)
    fn connect(&mut self) -> Result<usize, u32>;
    /// 서비스를 `access`로 연다
    fn open(&mut self, scm: usize, name: &str, access: u32) -> Result<usize, u32>;
    /// 주인·DACL 글자. Err((오류 번호, 요구 크기)) — 122면 요구 크기로 다시
    fn query(&mut self, svc: usize, cap: u32) -> Result<String, (u32, u32)>;
    fn close(&mut self, h: usize);
}

/// 서비스 `name`의 SD와 받은 권한을 본다. 연 핸들은 모든 길에서 닫는다(S18)
pub fn probe_with(os: &mut dyn ScmOs, name: &str) -> Probe {
    if os.impersonating() {
        return Probe::Unreadable(ERROR_IMPERSONATING);
    }
    let scm = match os.connect() {
        Ok(h) => h,
        Err(e) => return Probe::Unreadable(e),
    };
    let r = probe_on(os, scm, name);
    os.close(scm);
    r
}

fn probe_on(os: &mut dyn ScmOs, scm: usize, name: &str) -> Probe {
    let svc = match os.open(scm, name, READ_CONTROL) {
        Ok(h) => h,
        Err(ERROR_SERVICE_DOES_NOT_EXIST) => return Probe::Missing,
        Err(e) => return Probe::Unreadable(e),
    };
    let sddl = query_sddl(os, svc);
    os.close(svc);
    let sddl = match sddl {
        Ok(s) => s,
        Err(e) => return Probe::Unreadable(e),
    };
    let mut granted = 0;
    for bit in PROBE_BITS {
        if let Ok(h) = os.open(scm, name, bit) {
            granted |= bit;
            os.close(h);
        }
    }
    Probe::Seen { sddl, granted }
}

fn query_sddl(os: &mut dyn ScmOs, svc: usize) -> Result<String, u32> {
    let mut cap = FIRST_CAP;
    for _ in 0..SD_TRIES {
        match os.query(svc, cap) {
            Ok(s) => return Ok(s),
            Err((ERROR_INSUFFICIENT_BUFFER, need)) if need > cap && need <= MAX_SD => cap = need,
            Err((e, _)) => return Err(e),
        }
    }
    Err(ERROR_INSUFFICIENT_BUFFER)
}

/// 서비스 기록 저장소: 확인 때 서비스 SD(`SERVICE_NAME` — 이름은 바꿀 수 없음, S17·S19)를 먼저 보고 그다음 안쪽 저장소의 확인(S14)
pub struct SvcChecked {
    os: Box<dyn ScmOs>,
    inner: Box<dyn Store>,
}

impl SvcChecked {
    pub fn new(os: Box<dyn ScmOs>, inner: Box<dyn Store>) -> SvcChecked {
        SvcChecked { os, inner }
    }
}

impl Store for SvcChecked {
    fn read(&mut self) -> Result<Value, u32> {
        self.inner.read()
    }
    fn write(&mut self, bytes: &[u8]) -> Result<(), u32> {
        self.inner.write(bytes)
    }
    fn check(&mut self) -> Result<(), u32> {
        // [NET-5f] 안쪽은 SD 판정이 통과한 뒤에만 — 안쪽 저장소는 이것을 Security 못 읽음 갈음 근거 ①로 쓴다(net5f D-T1 (다))
        judge_service(&probe_with(self.os.as_mut(), SERVICE_NAME))?;
        self.inner.check_after_service_sd()
    }
}

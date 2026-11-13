// [CORE-1] --port 값 해석 (R1·W7·G1): 십진 숫자 1~65535만, `+`·앞의 0·`0`·공백·다른 숫자 글자는 거부
use sumun::core::port::{parse_port, port_from_args, DEFAULT_PORT};

fn s(v: &[&str]) -> Vec<String> {
    v.iter().map(|x| x.to_string()).collect()
}

#[test]
fn accepts_plain_decimal_1_to_65535() {
    assert_eq!(parse_port("8080"), Ok(8080));
    assert_eq!(parse_port("1"), Ok(1));
    assert_eq!(parse_port("65535"), Ok(65535));
    assert_eq!(parse_port("3128"), Ok(3128));
}

#[test]
fn rejects_zero_sign_leading_zero_space_and_other_digits() {
    for bad in [
        "0", "00", "+8080", "08080", "65536", "99999", "-1", " 8080", "8080 ", "8080\n", "0x1f90", "8_080", "８０８０", "٨٠٨٠", "", "1e3",
        "<img src=x onerror=alert(1)>",
    ] {
        assert_eq!((bad, parse_port(bad).is_err()), (bad, true));
    }
}

#[test]
fn port_from_args_default_joined_split_and_conflicts() {
    // G1: 인자가 없으면 기본 8080
    assert_eq!(DEFAULT_PORT, 8080);
    assert_eq!(port_from_args(&[]), Ok(8080));
    // WebDriver(msedgedriver)는 인자를 `--port=P` 한 덩어리로만 그대로 넘긴다 [확인됨: scripts/probe/core1-webdriver.mjs]
    assert_eq!(port_from_args(&s(&["--port=3129"])), Ok(3129));
    assert_eq!(port_from_args(&s(&["--port", "3130"])), Ok(3130));
    // 값 없음, 잘못된 값, 서로 다른 두 값은 거부
    assert!(port_from_args(&s(&["--port"])).is_err());
    assert!(port_from_args(&s(&["--port="])).is_err());
    assert!(port_from_args(&s(&["--port", "0"])).is_err());
    assert!(port_from_args(&s(&["--port=+8080"])).is_err());
    assert!(port_from_args(&s(&["--port", "1", "--port", "2"])).is_err());
    // 모르는 인자는 무시한다(포트에 영향 없음)
    assert_eq!(port_from_args(&s(&["--something", "--port=3131"])), Ok(3131));
}

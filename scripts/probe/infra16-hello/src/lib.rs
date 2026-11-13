// [INFRA-16] 실측용 크레이트: MSVC 링커와 cargo test가 동작하는지 확인한다.
pub fn add(a: i32, b: i32) -> i32 {
    a + b
}

#[cfg(test)]
mod tests {
    #[test]
    fn add_works() {
        assert_eq!(super::add(2, 3), 5);
    }
}

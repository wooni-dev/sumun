// [INFRA-18] node --test에 넘길 인자. scripts/test.mjs가 쓰고, test/infra/test-force-exit.test.mjs가 같은 인자로 시험한다.
// --test-force-exit: 테스트가 다 끝난 뒤 열린 핸들(서버·소켓)이 남아도 테스트 파일 프로세스가 끝난다.
//   정리 실수(예: app.close 실패로 서버 닫기가 건너뛰어짐)가 있어도 전체 실행이 멈추지 않고, 실패는 실패로 junit에 남는다(CORE 보고서 결정 2).
export function nodeTestArgs(junitPath, targets) {
  return ['--test', '--test-force-exit', '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=junit', `--test-reporter-destination=${junitPath}`, ...targets];
}

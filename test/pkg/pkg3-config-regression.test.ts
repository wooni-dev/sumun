// [PKG-3] 회귀(구현 전에도 통과): 코드 서명 설정은 두지 않는다(D3 — 인증서는 사용자 몫, 보고서 결정 항목),
// 제품 이름·식별자는 그대로(데이터·설치 경로가 이 이름에 기댄다)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../core/_app.mjs';

test('D3: 서명 설정(certificateThumbprint·signCommand) 없음, productName sumun·identifier dev.sumun.app 그대로', () => {
  const c = JSON.parse(readFileSync(path.join(ROOT, 'tauri.conf.json'), 'utf8'));
  const w = c.bundle?.windows ?? {};
  assert.equal(w.certificateThumbprint ?? null, null, 'certificateThumbprint 없음');
  assert.equal(w.signCommand ?? null, null, 'signCommand 없음');
  assert.equal(c.productName, 'sumun');
  assert.equal(c.identifier, 'dev.sumun.app');
});

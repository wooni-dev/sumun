import test from 'node:test';
test('pass1', () => {});
test('fail1', () => { throw new Error('x'); });

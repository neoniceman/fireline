// vfx/glow.js — 글로우 사전 베이크 유틸 (지시서 §10.2 글로우 규약, 계약 B18)
// 담당: content-vfx.
//
// 규약(§10.2): 발광 요소만 BlurFilter로 "사전 베이크"한 텍스처를 만들어 additive 합성한다.
//   - 런타임 오브젝트에 BlurFilter 상시 부착 금지 (실시간 필터 남용 금지).
//   - 이 함수는 초기화 시 1회 호출해 텍스처(RenderTexture)를 얻는 용도. 반환 텍스처는
//     Sprite(tex) + `sprite.blendMode = 'add'` 로 합성한다.
//   - M1에서는 유틸만 제공한다 (실제 발광 요소 배선은 M2+ 태스크).

import { Graphics, Container, RenderTexture, BlurFilter } from 'pixi.js';

const GLOW_BLUR = 8;    // 블러 강도 (사전 베이크 전용)
const GLOW_QUALITY = 4; // 블러 패스 품질
const GLOW_PAD = 16;    // 블러 번짐 여유 — 텍스처 가장자리 클리핑 방지

// drawFn(g, color, size): [0,size]×[0,size] 로컬 좌표에 발광 원본 형태를 그린다.
// 반환: 블러가 구워진 정사각 RenderTexture (한 변 = size + GLOW_PAD*2). 파기 책임은 호출측.
export function bakeGlowTexture(app, drawFn, size, color) {
  const g = new Graphics();
  drawFn(g, color, size);

  const container = new Container();
  container.addChild(g);
  container.x = GLOW_PAD; // 패딩만큼 안쪽으로 밀어 블러가 잘리지 않게
  container.y = GLOW_PAD;
  container.filters = [new BlurFilter({ strength: GLOW_BLUR, quality: GLOW_QUALITY })];

  const dim = size + GLOW_PAD * 2;
  const rt = RenderTexture.create({
    width: dim,
    height: dim,
    resolution: app.renderer.resolution,
  });

  app.renderer.render({ container, target: rt, clear: true });

  g.destroy();
  container.destroy();
  return rt;
}

// ズームのバー：ツマミの位置と拡大率を結びつける。
//
// 拡大率をそのままツマミの位置にすると、5%〜100% が左端のわずかな幅に
// 押し込まれてしまう。そこで「同じ幅を動かすと同じ倍率だけ変わる」目盛りにする。
// この目盛りでは、5% と 2000% のちょうど真ん中が 100% になる。

import { MAX_SCALE, MIN_SCALE } from './camera.js';

const STEPS = 200;

export class ZoomBar {
  constructor({ slider, label, camera }) {
    this.slider = slider;
    this.label = label;
    slider.min = 0;
    slider.max = STEPS;
    slider.step = 1;
    slider.addEventListener('input', () => {
      const scale = MIN_SCALE * (MAX_SCALE / MIN_SCALE) ** (slider.valueAsNumber / STEPS);
      camera.zoomAt(camera.screenCenter, scale / camera.scale);
    });
  }

  /** 今の拡大率に、ツマミと数字を合わせる。 */
  show(scale) {
    const percent = scale * 100;
    const text = `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
    this.slider.value = (Math.log(scale / MIN_SCALE) / Math.log(MAX_SCALE / MIN_SCALE)) * STEPS;
    this.slider.setAttribute('aria-valuetext', text);
    this.label.value = text;
  }
}

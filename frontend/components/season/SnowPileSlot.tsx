"use client";

// مكان كومة الثلج فوق بطاقة الموسم — منقول من ختونة (snow-pile-slot.tsx). ينحط قبل البطاقة مباشرة،
// والـcanvas ينرسم بعد الـhydration بس (false بالسيرفر وبالـhydration) حتى XmasSnow يرسم عليه بلا ما
// يخربط شجرة React. مخفي برّا الموسم (app/season.css → .ny-snow-pile).

import { useSyncExternalStore } from "react";

const noop = () => () => {};

export function SnowPileSlot() {
  const on = useSyncExternalStore(noop, () => true, () => false);
  return <div className="ny-snow-pile" aria-hidden="true">{on && <canvas />}</div>;
}

"use client";

/**
 * لولو بطاقية الموسم (المالك 2026-11-30: «الطاقية على أيقونة لولو غلط، وماكو طاقية بقسم لولو»).
 * الطاقية تقعد على قبة الراس (أعلى ~30% من صورة الوجه) بنسبة من حجم لولو، فتصح بكل حجم، والطفو
 * (`lolo-float`) على الغلاف حتى الطاقية تطفو ويا الراس بدل ما تبقى واقفة. الطاقية مخفية برّا الموسم
 * (app/season.css → .xmas-hat).
 */

import type { ComponentProps } from "react";
import { LoloFace } from "@/components/shop/LoloFace";

export function LoloWithHat({ float, wrapClassName = "", ...face }: ComponentProps<typeof LoloFace> & { wrapClassName?: string }) {
  return (
    <span className={`relative inline-block shrink-0 ${float ? "lolo-float" : ""} ${wrapClassName}`}>
      <LoloFace {...face} />
      <span className="xmas-hat xmas-hat--head" aria-hidden="true" />
    </span>
  );
}

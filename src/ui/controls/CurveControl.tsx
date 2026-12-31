import { t } from "@src/i18n";
import { useCurveEditor } from "./useCurveEditor";
import { Button } from "../Button";
import { TextField } from "../Field";
import s from "./CurveControl.module.css";

type CurveControlProps = {
  label: string;
  value: unknown;
  onChange: (value: string) => void;
};

export const CurveControl = ({ label, value, onChange }: CurveControlProps) => {
  const curve = useCurveEditor(value, onChange);
  return (
    <>
      <svg
        ref={curve.svgRef}
        className={s.editor}
        role="img"
        aria-label={t("{label} curve. Edit it with the points field below.", { label })}
        viewBox="0 0 255 255"
        onPointerDown={(event) => curve.addPointAt(event.clientX, event.clientY)}
      >
        <path className={s.guide} d="M0 255 255 0" />
        <path className={s.path} d={curve.pathD} />
        {curve.points.map(([x, y], index) => (
          // Two points can share a position and dragging moves them, so the index is the identity.
          <g
            key={index}
            className={s.point}
            onPointerDown={(event) => {
              event.stopPropagation();
              curve.startDrag(index);
            }}
            onDoubleClick={() => curve.removePoint(index)}
          >
            <circle className={s.hit} cx={x} cy={255 - y} r={16} />
            <circle className={s.dot} cx={x} cy={255 - y} r={4.5} />
          </g>
        ))}
      </svg>
      <p className={s.help}>{t("Click to add a point, drag to move, double-click to remove.")}</p>
      <div className={s.points}>
        <TextField
          label={t("{label} points", { label })}
          value={curve.draft}
          spellCheck={false}
          onChange={(event) => curve.editText(event.target.value)}
        />
        <Button onClick={curve.invert}>{t("Invert")}</Button>
      </div>
    </>
  );
};

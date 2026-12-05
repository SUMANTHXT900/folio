import { useEffect, useRef, useState } from 'react';
import type { CameraRange } from './cameraControls';
import { useTheme } from '../../theme';

export default function FinderControls({
  range,
  zoom,
  onZoom,
}: {
  range: CameraRange;
  zoom: number;
  onZoom: (value: number) => void;
}) {
  const { theme } = useTheme();
  const isOg = theme !== 'dark-glass';
  const [draft, setDraft] = useState(zoom);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => setDraft(zoom), [zoom]);
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div className="flex min-h-11 items-center gap-3 px-3 text-sm">
      <label className="flex min-w-0 flex-1 items-center gap-3">
        Zoom
        <input
          type="range"
          min={range.min}
          max={range.max}
          step={range.step}
          value={draft}
          className={`h-11 min-w-0 flex-1 ${isOg ? 'accent-brass-400' : 'accent-cyan-300'}`}
          onChange={(event) => {
            const value = Number(event.target.value);
            setDraft(value);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => onZoom(value), 100);
          }}
        />
      </label>
      <button
        type="button"
        className={`min-h-11 px-2 ${isOg ? 'text-brass-300' : 'text-cyan-200'}`}
        onClick={() => {
          clearTimeout(timer.current);
          setDraft(range.min);
          onZoom(range.min);
        }}
      >
        Reset
      </button>
    </div>
  );
}

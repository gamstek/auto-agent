import { Gauge } from 'lucide-react';
import './InstrumentIcon.css';

export function InstrumentIcon({ size = 20 }: { size?: number }) {
  return (
    <Gauge
      className="instrument-icon"
      data-icon="instrument"
      size={size}
      strokeWidth="1.8"
      aria-hidden="true"
    />
  );
}

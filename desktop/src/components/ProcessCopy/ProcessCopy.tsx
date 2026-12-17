import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import './ProcessCopy.css';

export function ProcessCopy({ label, content }: { label: string; content: () => string }) {
  const [feedback, setFeedback] = useState('');
  const timer = useRef<number | undefined>(undefined);
  const attempt = useRef(0);
  useEffect(
    () => () => {
      attempt.current++;
      window.clearTimeout(timer.current);
    },
    [],
  );
  async function copy() {
    const id = ++attempt.current;
    window.clearTimeout(timer.current);
    let message = '已复制';
    try {
      await navigator.clipboard.writeText(content());
    } catch {
      message = '复制失败，请手动复制';
    }
    if (id !== attempt.current) return;
    setFeedback(message);
    timer.current = window.setTimeout(() => setFeedback(''), 2000);
  }
  return (
    <span className="process-copy">
      <button type="button" onClick={copy} title={label} aria-label={label}>
        {feedback === '已复制' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
      </button>
      <span role="status">{feedback}</span>
    </span>
  );
}

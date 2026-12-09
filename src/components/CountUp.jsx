import React, { useEffect, useRef, useState } from 'react';
import { motionEnabled } from './MotionPress';

export default function CountUp({ value, suffix = '' }) {
  const numeric = typeof value === 'number' && Number.isFinite(value);
  const [shown, setShown] = useState(numeric && motionEnabled ? 0 : value);
  const node = useRef(null);

  useEffect(() => {
    if (!numeric || !motionEnabled) {
      setShown(value);
      return undefined;
    }
    const element = node.current;
    if (!element) return undefined;
    let frame = 0;
    let start = 0;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const tick = (time) => {
      if (!start) start = time;
      const progress = reduce ? 1 : Math.min((time - start) / 700, 1);
      setShown(Math.round(value * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = window.requestAnimationFrame(tick);
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) {
        setShown(0);
        return;
      }
      window.cancelAnimationFrame(frame);
      start = 0;
      frame = window.requestAnimationFrame(tick);
    }, { threshold: 0.6 });
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [numeric, value]);

  return <strong ref={node}>{shown}{numeric ? suffix : ''}</strong>;
}

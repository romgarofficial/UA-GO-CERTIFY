import React from 'react';
import { Button as AnimateButton } from '@animate-ui/react/primitives/buttons/button';

export const motionEnabled = import.meta.env.VITE_ENABLE_MOTION !== 'false';

export default function MotionPress({ children }) {
  return motionEnabled ? <AnimateButton asChild>{children}</AnimateButton> : children;
}

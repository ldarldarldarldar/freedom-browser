import React, { Suspense, lazy } from 'react';

/**
 * A window or page whose code is loaded when it is first opened.
 * Each has a Suspense boundary of its own, so loading one never hides what is already on screen.
 */
export function lazyWindow<P extends object>(load: () => Promise<React.ComponentType<P>>): React.FC<P> {
  const Loaded = lazy(async () => ({ default: await load() })) as unknown as React.ComponentType<P>;
  return (props) => (
    <Suspense fallback={null}>
      <Loaded {...props} />
    </Suspense>
  );
}

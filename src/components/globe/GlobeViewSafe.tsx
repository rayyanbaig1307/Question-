import { Component, type ReactNode } from 'react';
import { TurboModuleRegistry } from 'react-native';

import type { GlobeProps, GlobeView as GlobeViewType } from './GlobeView';

export type { GlobePerson, GlobeProps, GlobeSpot } from './GlobeView';

// The 3D globe 🌍 is drawn with Skia, a native part of the app. An app built before Skia was added doesn't have
// it – so the globe is only loaded when it's there. Without it (or if the globe ever fails), the friend map shows
// the whole world its old way.
const Real: typeof GlobeViewType | null = TurboModuleRegistry.get('RNSkiaModule')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('./GlobeView').GlobeView
  : null;

export const GLOBE_AVAILABLE = Real !== null;

// If anything inside the globe fails while it's being put on screen, it says so (onBroken) and shows nothing –
// the map under it is still there.
class GlobeGuard extends Component<{ onBroken: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn('The globe could not be shown', error);
    this.props.onBroken();
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function Globe(props: GlobeProps) {
  if (!Real) return null;
  return (
    <GlobeGuard onBroken={props.onBroken}>
      <Real {...props} />
    </GlobeGuard>
  );
}

import { Component, type ReactNode } from 'react';
import { TurboModuleRegistry } from 'react-native';

import type { GlobeProps, GlobeView as GlobeViewType } from './GlobeView';

export type { GlobePerson, GlobeProps, GlobeSpot } from './GlobeView';

// Our own drawn 3D globe 🌍 is SWITCHED OFF: the owner picked Apple's own 3D map instead (30 Nov – the friend map on
// an iPhone is now Apple's round Earth all the way down to the streets). Everything for the drawn globe is still
// here and tested; set this to true to bring it back behind the map's 🌍 button.
const DRAWN_GLOBE_ON: boolean = false;

// The drawn globe uses Skia, a native part of the app. An app built before Skia was added doesn't have it – so
// the globe is only loaded when it's there. Without it (or if the globe ever fails), the friend map shows the
// whole world its normal way.
const Real: typeof GlobeViewType | null = DRAWN_GLOBE_ON && TurboModuleRegistry.get('RNSkiaModule')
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

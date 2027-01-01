import type { ImageSourcePropType } from 'react-native';

import type { CoverFeel } from '@/lib/journalLooks';

// The small repeating pictures the journal is drawn with, in one place (so the tests can stand them in with one
// module). They are made by scripts/make-journal-textures.py – Peekaboo's own, nothing copied.
export const COVER_TEXTURE: Record<CoverFeel, ImageSourcePropType> = {
  leather: require('../../../assets/journal/leather.png'),
  cloth: require('../../../assets/journal/cloth.png'),
  marble: require('../../../assets/journal/marble.png'),
  computer: require('../../../assets/journal/grid.png'),
};
// The dots on the paper.
export const PAPER_DOTS: ImageSourcePropType = require('../../../assets/journal/dots.png');

import { describe, expect, it } from 'vitest';

import { cropBox } from '@/features/social/lib/prepare-media';

describe('Instagram photo shapes', () => {
  it('crops a tall iPhone photo (3:4) to 4:5, centred', () => {
    expect(cropBox(3024, 4032)).toEqual({ sx: 0, sy: 126, sw: 3024, sh: 3780 });
  });
  it('crops a very wide photo to 1.91:1', () => {
    expect(cropBox(4000, 1000)).toEqual({ sx: 1045, sy: 0, sw: 1910, sh: 1000 });
  });
  it('leaves squares and 4:5 alone', () => {
    expect(cropBox(1080, 1080)).toEqual({ sx: 0, sy: 0, sw: 1080, sh: 1080 });
    expect(cropBox(1080, 1350)).toEqual({ sx: 0, sy: 0, sw: 1080, sh: 1350 });
  });
});

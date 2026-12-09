import { describe, it, expect } from 'vitest';
import { nudgeArea } from './nudgeArea';

describe('nudgeArea', () => {
  it('centres the nudges over the open view (right of the rail)', () => {
    expect(nudgeArea({ left: 60, right: 1440 }, [])).toEqual({ cx: 750, w: 1380 });
  });
  it('keeps them left of a side panel or drawer docked on the right', () => {
    expect(nudgeArea({ left: 60, right: 1440 }, [{ left: 900, right: 1440 }])).toEqual({ cx: 480, w: 840 });
  });
  it('ignores a box that is not a right-hand panel (it starts at the area\'s own left)', () => {
    expect(nudgeArea({ left: 60, right: 1440 }, [{ left: 60, right: 400 }])).toEqual({ cx: 750, w: 1380 });
  });
  it('a panel that leaves too little room (a slide-over on a narrow window) does not squeeze them', () => {
    expect(nudgeArea({ left: 62, right: 740 }, [{ left: 300, right: 740 }])).toEqual({ cx: 401, w: 678 });
  });
  it('no area: no placement (the stylesheet default applies)', () => {
    expect(nudgeArea(null, [])).toBeNull();
  });
});

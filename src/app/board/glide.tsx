'use client';

import { Component, createRef, type ReactNode } from 'react';

type Spot = { element: HTMLElement; left: number; top: number; x: number; y: number };

const GLIDE = 'glide';
const glideOf = (element: HTMLElement) => element.getAnimations().find(({ id }) => id === GLIDE);

type Props = {
  className: string;
  label: string;
  isDragging: () => boolean;
  children: ReactNode;
};

/**
 * Slides each note from where it was to where it now belongs, except during a drag, when dnd-kit
 * does it. A class, because only getSnapshotBeforeUpdate can measure just before the page changes.
 */
export class Glide extends Component<Props> {
  private readonly root = createRef<HTMLElement>();

  private spots(): Map<string, Spot> {
    const spots = new Map<string, Spot>();
    const origin = this.root.current?.getBoundingClientRect();
    if (!origin) return spots;
    for (const element of this.root.current?.querySelectorAll<HTMLElement>('[data-note]') ?? []) {
      const box = element.getBoundingClientRect();
      // Hidden columns have no size. dnd-kit keeps a place for a dragged note with a copy of it.
      if (box.width === 0 || element.matches('[data-dnd-placeholder]')) continue;
      spots.set(element.dataset.note ?? '', {
        element,
        left: element.offsetLeft,
        top: element.offsetTop,
        x: box.x + box.width / 2 - origin.x,
        y: box.y - origin.y,
      });
    }
    return spots;
  }

  override getSnapshotBeforeUpdate() {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    return still || this.props.isDragging() ? null : this.spots();
  }

  override componentDidUpdate(_: unknown, __: unknown, before: Map<string, Spot> | null) {
    if (!before) return;
    const moved = [...this.spots()].filter(([id, { element, left, top }]) => {
      const old = before.get(id);
      // dnd-kit is still settling a dropped note while it is in the top layer.
      if (!old || element.matches(':popover-open')) return false;
      return old.element !== element || old.left !== left || old.top !== top;
    });
    for (const [, { element }] of moved) glideOf(element)?.cancel();
    const after = this.spots();
    for (const [id] of moved) {
      const from = before.get(id);
      const to = after.get(id);
      if (!from || !to) continue;
      const changedColumn = from.element !== to.element;
      const zIndex = changedColumn ? 1 : 0;
      to.element.animate(
        [
          { translate: `${from.x - to.x}px ${from.y - to.y}px`, zIndex },
          { translate: '0 0', zIndex },
        ],
        { id: GLIDE, duration: changedColumn ? 360 : 260, easing: 'cubic-bezier(0.3, 0, 0.1, 1)' },
      );
    }
  }

  override render() {
    const { className, label, children } = this.props;
    return (
      <main ref={this.root} className={`relative ${className}`} aria-label={label}>
        {children}
      </main>
    );
  }
}

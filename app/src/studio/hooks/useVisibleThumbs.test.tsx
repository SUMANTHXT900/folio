import { act, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useVisibleThumbs } from './useVisibleThumbs';

it('keeps the observer across waves and requests only visible evicted pages', () => {
  const observers: FakeObserver[] = [];
  class FakeObserver {
    observe = vi.fn();
    disconnect = vi.fn();
    constructor(private callback: IntersectionObserverCallback) {
      observers.push(this);
    }
    emit(target: Element, isIntersecting: boolean) {
      this.callback(
        [{ target, isIntersecting } as IntersectionObserverEntry],
        this as unknown as IntersectionObserver,
      );
    }
  }
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  const request = vi.fn();
  function Grid({ thumbs, layout }: { thumbs: string[]; layout: number }) {
    const ref = useVisibleThumbs(thumbs, false, request, layout);
    return (
      <div ref={ref}>
        <div data-thumb-page="1" />
        <div data-thumb-page="2" />
      </div>
    );
  }
  const view = render(<Grid thumbs={['first', 'second']} layout={0} />);
  expect(observers).toHaveLength(1);
  const [first, second] = view.container.querySelectorAll('[data-thumb-page]');
  act(() => {
    observers[0]!.emit(first!, true);
    observers[0]!.emit(second!, false);
  });
  view.rerender(<Grid thumbs={['', '']} layout={0} />);
  expect(request).toHaveBeenCalledWith([1]);
  expect(observers).toHaveLength(1);
  expect(observers[0]!.disconnect).not.toHaveBeenCalled();
  view.rerender(<Grid thumbs={['', '']} layout={1} />);
  expect(observers).toHaveLength(2);
  expect(observers[0]!.disconnect).toHaveBeenCalledOnce();
  view.unmount();
});

afterEach(() => vi.unstubAllGlobals());

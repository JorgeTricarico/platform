import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  trackEvent,
  trackPageView,
  detectFrontendDeviceType,
  __setAnalyticsEnabledForTests,
  __clearAnalyticsQueueForTests,
  __getAnalyticsQueueForTests,
  __flushAnalyticsNowForTests,
} from './analytics';

describe('analytics', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __setAnalyticsEnabledForTests(true);
    __clearAnalyticsQueueForTests();
    localStorage.clear();
    sessionStorage.clear();
    Object.defineProperty(window, 'location', {
      value: { href: 'https://zenko-app.onrender.com/#garments', search: '' },
      writable: true,
      configurable: true,
    });
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      writable: true,
      configurable: true,
    });
    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn().mockReturnValue({ matches: false }),
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    __setAnalyticsEnabledForTests(null);
    __clearAnalyticsQueueForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('queues events and infers staff actor and userName from JWT', () => {
    const payload = btoa(JSON.stringify({ name: 'Ana', email: 'ana@zenko.ar' }));
    localStorage.setItem('auth_token', `h.${payload}.s`);

    trackEvent('ticket_download', { feature: 'garments', metadata: { count: 1 } });
    const q = __getAnalyticsQueueForTests();
    expect(q).toHaveLength(1);
    expect(q[0]).toMatchObject({
      business: 'zenco',
      source: 'frontend',
      actor: 'staff',
      event: 'ticket_download',
      feature: 'garments',
      userName: 'Ana',
      deviceType: 'desktop',
      metadata: { count: 1 },
    });
    expect(q[0].sessionId).toBeTruthy();
  });

  it('trackPageView records page_view with feature=tab', () => {
    trackPageView('finances');
    const q = __getAnalyticsQueueForTests();
    expect(q[0]).toMatchObject({
      event: 'page_view',
      feature: 'finances',
      metadata: { tab: 'finances' },
    });
  });

  it('infers client actor on public status view', () => {
    Object.defineProperty(window, 'location', {
      value: { href: 'https://zenko-app.onrender.com/?view=status&order=537', search: '?view=status&order=537' },
      writable: true,
      configurable: true,
    });
    trackEvent('public_order_viewed', { feature: 'public_status' });
    expect(__getAnalyticsQueueForTests()[0].actor).toBe('client');
  });

  it('detects pwa, mobile and desktop device types', () => {
    expect(detectFrontendDeviceType()).toBe('desktop');

    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 13; Mobile)',
      configurable: true,
    });
    expect(detectFrontendDeviceType()).toBe('mobile');

    Object.defineProperty(window, 'matchMedia', {
      value: vi.fn().mockReturnValue({ matches: true }),
      configurable: true,
    });
    expect(detectFrontendDeviceType()).toBe('pwa');
  });

  it('flushes queued events in a single batch POST /api/usage with keepalive', async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    vi.stubGlobal('fetch', mockFetch);

    trackEvent('a', { feature: 'garments' });
    trackEvent('b', { feature: 'dashboard' });
    await __flushAnalyticsNowForTests();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, opts] = mockFetch.mock.calls[0];
    expect(url).toMatch(/\/api\/usage$/);
    expect(opts.method).toBe('POST');
    expect(opts.keepalive).toBe(true);
    const body = JSON.parse(opts.body);
    expect(body.events).toHaveLength(2);
    expect(__getAnalyticsQueueForTests()).toHaveLength(0);
  });

  it('swallows network errors silently', async () => {
    const mockFetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', mockFetch);

    trackEvent('a');
    await expect(__flushAnalyticsNowForTests()).resolves.toBeUndefined();
  });

  it('caps queue size and auto-flushes when reaching MAX_QUEUE (30)', async () => {
    const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    vi.stubGlobal('fetch', mockFetch);

    for (let i = 0; i < 30; i++) {
      trackEvent(`evt_${i}`);
    }
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('does not queue anything when disabled', () => {
    __setAnalyticsEnabledForTests(false);
    trackEvent('ignored_event');
    expect(__getAnalyticsQueueForTests()).toHaveLength(0);
  });

  it('includes rounded durationMs when provided', () => {
    trackEvent('public_order_time_spent', { feature: 'public_status', actor: 'client', durationMs: 4321.7 });
    expect(__getAnalyticsQueueForTests()[0].durationMs).toBe(4322);
  });
});

import { describe, expect, it } from 'vitest';
import type { PostSnapshot } from '@psmile/core';
import {
  classifyInstagramHttpResponse,
  executeDomFallbackWithConfirmation,
  isInstagramCommentSubmissionResponse,
  parseInstagramProfilePosts,
  type DomCommentSubmissionDriver,
  type RawIgFetchEnvelope,
} from '../src/instagram/gateway.js';

const SAMPLE_POST: PostSnapshot = {
  pk: '35099',
  shortcode: 'DOM99',
  caption: 'รหัส F 🦋 #.ฟ้า',
  thumbnailUrl: null,
  permalink: 'https://www.instagram.com/p/DOM99/',
  takenAt: '2026-12-28T12:00:00.000Z',
  commentCount: 0,
};

describe('Instagram Gateway HTTP Classifier, DOM Confirmation & Payload Parser', () => {
  it('classifies HTTP 200 status=ok JSON as ok', () => {
    const res = classifyInstagramHttpResponse({
      status: 200,
      redirected: false,
      finalUrl: 'https://www.instagram.com/api/v1/web/comments/123/add/',
      contentType: 'application/json',
      bodyText: '{"status":"ok","id":"999"}',
      json: { status: 'ok', id: '999' },
    });

    expect(res).toEqual({ kind: 'ok' });
  });

  it('immediately classifies HTTP 429 and feedback_required spam blocks as rate_limit_429 SafetyHaltSignal', () => {
    const http429 = classifyInstagramHttpResponse({
      status: 429,
      redirected: false,
      finalUrl: 'https://www.instagram.com/api/v1/users/web_profile_info/?username=lunayume.studio',
      contentType: 'application/json',
      bodyText: '{"message":"Please wait a few minutes before you try again."}',
      json: { message: 'Please wait a few minutes before you try again.' },
    });

    expect(http429.kind).toBe('halt');
    if (http429.kind === 'halt') {
      expect(http429.signal.reason).toBe('rate_limit_429');
      expect(http429.signal.statusCode).toBe(429);
    }

    const spamBlock = classifyInstagramHttpResponse({
      status: 400,
      redirected: false,
      finalUrl: 'https://www.instagram.com/api/v1/web/comments/123/add/',
      contentType: 'application/json',
      bodyText: '{"message":"feedback_required","spam":true,"status":"fail"}',
      json: { message: 'feedback_required', spam: true, status: 'fail' },
    });

    expect(spamBlock.kind).toBe('halt');
    if (spamBlock.kind === 'halt') {
      expect(spamBlock.signal.reason).toBe('rate_limit_429');
    }
  });

  it('immediately classifies checkpoint redirects and challenge_required payloads as checkpoint_required', () => {
    const urlRedirect = classifyInstagramHttpResponse({
      status: 200,
      redirected: true,
      finalUrl: 'https://www.instagram.com/challenge/?next=/api/v1/',
      contentType: 'text/html',
      bodyText: '<html>Challenge</html>',
      json: null,
    });

    expect(urlRedirect.kind).toBe('halt');
    if (urlRedirect.kind === 'halt') {
      expect(urlRedirect.signal.reason).toBe('checkpoint_required');
    }

    const jsonChallenge = classifyInstagramHttpResponse({
      status: 400,
      redirected: false,
      finalUrl: 'https://www.instagram.com/api/v1/web/comments/123/add/',
      contentType: 'application/json',
      bodyText: '{"message":"checkpoint_required","checkpoint_url":"/challenge/123/"}',
      json: {
        message: 'checkpoint_required',
        checkpoint_url: '/challenge/123/',
      },
    });

    expect(jsonChallenge.kind).toBe('halt');
    if (jsonChallenge.kind === 'halt') {
      expect(jsonChallenge.signal.reason).toBe('checkpoint_required');
    }
  });

  it('immediately classifies login redirects and HTTP 401/403 as login_redirect / auth_lost', () => {
    const loginRedirect = classifyInstagramHttpResponse({
      status: 200,
      redirected: true,
      finalUrl: 'https://www.instagram.com/accounts/login/?next=/api/v1/',
      contentType: 'text/html',
      bodyText: '<html>Login</html>',
      json: null,
    });

    expect(loginRedirect.kind).toBe('halt');
    if (loginRedirect.kind === 'halt') {
      expect(loginRedirect.signal.reason).toBe('login_redirect');
    }

    const http401 = classifyInstagramHttpResponse({
      status: 401,
      redirected: false,
      finalUrl: 'https://www.instagram.com/api/v1/users/web_profile_info/',
      contentType: 'application/json',
      bodyText: '{"status":"fail"}',
      json: { status: 'fail' },
    });

    expect(http401.kind).toBe('halt');
    if (http401.kind === 'halt') {
      expect(http401.signal.reason).toBe('auth_lost');
    }
  });

  it('classifies non-halt HTTP 404/500 and GraphQL errors as recoverable_error', () => {
    const res = classifyInstagramHttpResponse({
      status: 404,
      redirected: false,
      finalUrl: 'https://www.instagram.com/api/v1/web/comments/123/add/',
      contentType: 'text/plain',
      bodyText: 'Not Found',
      json: null,
    });
    expect(res.kind).toBe('recoverable_error');

    const gqlRejected = classifyInstagramHttpResponse({
      status: 200,
      redirected: false,
      finalUrl: 'https://www.instagram.com/graphql/query',
      contentType: 'application/json',
      bodyText: '{"errors":[{"message":"Commenting is disabled on this post"}]}',
      json: { errors: [{ message: 'Commenting is disabled on this post' }] },
    });
    expect(gqlRejected.kind).toBe('recoverable_error');
  });

  it('matches REST and GraphQL comment submission URLs accurately', () => {
    expect(
      isInstagramCommentSubmissionResponse(
        'https://www.instagram.com/api/v1/web/comments/35099/add/',
        'POST',
      ),
    ).toBe(true);
    expect(
      isInstagramCommentSubmissionResponse(
        'https://www.instagram.com/graphql/query',
        'POST',
        'fb_api_req_friendly_name=usePolarisPostCommentAddMutation',
      ),
    ).toBe(true);
    expect(
      isInstagramCommentSubmissionResponse(
        'https://www.instagram.com/graphql/query',
        'POST',
        'fb_api_req_friendly_name=PolarisFeedTimelineRootV2Query',
      ),
    ).toBe(false);
    expect(
      isInstagramCommentSubmissionResponse(
        'https://www.instagram.com/api/v1/web/comments/35099/add/',
        'GET',
      ),
    ).toBe(false);
  });

  it('confirms DOM fallback comment API responses before reporting ok, propagating SafetyHaltSignal or errors', async () => {
    const makeDriver = (opts: {
      landedUrl?: string;
      postSubmitUrl?: string;
      envelope: RawIgFetchEnvelope | null;
    }): DomCommentSubmissionDriver => {
      let url = opts.landedUrl ?? SAMPLE_POST.permalink;
      return {
        gotoPermalink: async (target) => {
          url = opts.landedUrl ?? target;
        },
        currentUrl: () => url,
        fillAndSubmitAndAwaitResponse: async () => {
          if (opts.postSubmitUrl) {
            url = opts.postSubmitUrl;
          }
          return opts.envelope;
        },
      };
    };

    // 1. Confirmed HTTP 200 status=ok -> ok: true
    const confirmed = await executeDomFallbackWithConfirmation({
      driver: makeDriver({
        envelope: {
          status: 200,
          redirected: false,
          finalUrl: 'https://www.instagram.com/api/v1/web/comments/35099/add/',
          contentType: 'application/json',
          bodyText: '{"status":"ok","id":"c_777"}',
          json: { status: 'ok', id: 'c_777' },
        },
      }),
      post: SAMPLE_POST,
      code: 'ฟ้า',
      startedAt: performance.now() - 120,
    });
    expect(confirmed).toMatchObject({
      ok: true,
      method: 'dom_fallback',
      commentId: 'c_777',
    });

    // 2. HTTP 429 during DOM submission -> returns SafetyHaltSignal (NEVER ok: true)
    const rateLimited = await executeDomFallbackWithConfirmation({
      driver: makeDriver({
        envelope: {
          status: 429,
          redirected: false,
          finalUrl: 'https://www.instagram.com/api/v1/web/comments/35099/add/',
          contentType: 'application/json',
          bodyText: '{"message":"rate_limit"}',
          json: { message: 'rate_limit' },
        },
      }),
      post: SAMPLE_POST,
      code: 'ฟ้า',
      startedAt: performance.now(),
    });
    expect(rateLimited).toMatchObject({
      ok: false,
      haltSignal: { reason: 'rate_limit_429' },
    });

    // 3. GraphQL checkpoint_required payload during DOM submission -> returns checkpoint SafetyHaltSignal
    const gqlCheckpoint = await executeDomFallbackWithConfirmation({
      driver: makeDriver({
        envelope: {
          status: 200,
          redirected: false,
          finalUrl: 'https://www.instagram.com/graphql/query',
          contentType: 'application/json',
          bodyText: '{"errors":[{"message":"checkpoint_required"}]}',
          json: { errors: [{ message: 'checkpoint_required' }] },
        },
      }),
      post: SAMPLE_POST,
      code: 'ฟ้า',
      startedAt: performance.now(),
    });
    expect(gqlCheckpoint).toMatchObject({
      ok: false,
      haltSignal: { reason: 'checkpoint_required' },
    });

    // 4. Unconfirmed / timed-out network response -> throws error (NEVER reports false positive ok)
    await expect(
      executeDomFallbackWithConfirmation({
        driver: makeDriver({ envelope: null }),
        post: SAMPLE_POST,
        code: 'ฟ้า',
        startedAt: performance.now(),
        timeoutMs: 2500,
      }),
    ).rejects.toThrow(/not confirmed/i);

    // 5. Rejected HTTP 500 / disabled comments -> throws error (NEVER reports false positive ok)
    await expect(
      executeDomFallbackWithConfirmation({
        driver: makeDriver({
          envelope: {
            status: 500,
            redirected: false,
            finalUrl: 'https://www.instagram.com/api/v1/web/comments/35099/add/',
            contentType: 'application/json',
            bodyText: '{"status":"fail","message":"Internal error"}',
            json: { status: 'fail', message: 'Internal error' },
          },
        }),
        post: SAMPLE_POST,
        code: 'ฟ้า',
        startedAt: performance.now(),
      }),
    ).rejects.toThrow(/rejected by Instagram/i);
  });

  it('parses web_profile_info GraphQL timeline edges and v1 feed items cleanly', () => {
    const graphqlPosts = parseInstagramProfilePosts({
      data: {
        user: {
          edge_owner_to_timeline_media: {
            edges: [
              {
                node: {
                  id: '35001',
                  shortcode: 'DF001',
                  thumbnail_src: 'https://cdn.example.com/1.jpg',
                  taken_at_timestamp: 1735390800,
                  edge_media_to_caption: {
                    edges: [{ node: { text: 'รหัส F 🦋 #.ฟ้า' } }],
                  },
                  edge_media_to_comment: { count: 2 },
                },
              },
            ],
          },
        },
      },
    });

    expect(graphqlPosts).toHaveLength(1);
    expect(graphqlPosts[0]).toMatchObject({
      pk: '35001',
      shortcode: 'DF001',
      caption: 'รหัส F 🦋 #.ฟ้า',
      thumbnailUrl: 'https://cdn.example.com/1.jpg',
      permalink: 'https://www.instagram.com/p/DF001/',
      commentCount: 2,
    });

    const v1Posts = parseInstagramProfilePosts({
      items: [
        {
          pk: '35002_99999',
          code: 'DF002',
          taken_at: 1735390900,
          comment_count: 0,
          caption: { text: 'คำจอง 🌼 @. "เดซี่ "' },
          image_versions2: {
            candidates: [{ url: 'https://cdn.example.com/2.jpg' }],
          },
        },
      ],
    });

    expect(v1Posts).toHaveLength(1);
    expect(v1Posts[0]).toMatchObject({
      pk: '35002',
      shortcode: 'DF002',
      caption: 'คำจอง 🌼 @. "เดซี่ "',
      commentCount: 0,
    });
  });
});

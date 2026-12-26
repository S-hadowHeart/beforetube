import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CHANNEL_ID_RE,
  isValidChannelId,
  parseChannelProfile,
  parseChannelVideoItems,
  parseChannelPage,
  parseChannelContinuation,
  parseChannelSearchResponse,
} from '../src/youtube.js';

const CHANNEL_ID = 'UCsXVk37bltHxD1rDPwtNM8Q';

function channelId(n) {
  return `UC${String(n).padStart(22, 'a')}`;
}

function profileFixture() {
  return {
    metadata: {
      channelMetadataRenderer: {
        externalId: CHANNEL_ID,
        title: 'Fallback title',
        description: 'Channel description from metadata',
        vanityChannelUrl: 'http://www.youtube.com/@kurzgesagt',
        avatar: {
          thumbnails: [{ url: 'https://yt3.googleusercontent.com/avatar-fallback=s88' }],
        },
      },
    },
    header: {
      pageHeaderRenderer: {
        content: {
          pageHeaderViewModel: {
            title: { content: 'Kurzgesagt – In a Nutshell' },
            metadata: {
              contentMetadataViewModel: {
                metadataRows: [
                  {
                    metadataParts: [
                      { text: { content: '@kurzgesagt' } },
                      { text: { content: '23.1M subscribers' } },
                      { text: { content: '268 videos' } },
                    ],
                  },
                ],
              },
            },
            image: {
              sources: [
                { url: 'https://yt3.googleusercontent.com/avatar-small=s88' },
                { url: 'https://yt3.googleusercontent.com/avatar-large=s900' },
              ],
            },
            banner: {
              image: {
                sources: [
                  { url: '//yt3.googleusercontent.com/banner-small=w1060' },
                  { url: 'https://yt3.googleusercontent.com/banner-large=w2120' },
                ],
              },
            },
          },
        },
      },
    },
  };
}

test('channel IDs are UC plus 22 URL-safe characters', () => {
  assert.equal(CHANNEL_ID_RE.test(CHANNEL_ID), true);
  assert.equal(isValidChannelId(CHANNEL_ID), true);
  assert.equal(isValidChannelId(channelId(7)), true);
  assert.equal(isValidChannelId('UCshort'), false);
  assert.equal(isValidChannelId('not-a-channel-id'), false);
  assert.equal(isValidChannelId(null), false);
});

test('parseChannelProfile reads title, handle, stats, images and canonical URL', () => {
  const profile = parseChannelProfile(profileFixture());
  assert.ok(profile);
  assert.equal(profile.id, CHANNEL_ID);
  assert.equal(profile.title, 'Kurzgesagt – In a Nutshell');
  assert.equal(profile.handle, '@kurzgesagt');
  assert.equal(profile.subscribersText, '23.1M subscribers');
  assert.equal(profile.videoCountText, '268 videos');
  assert.equal(profile.description, 'Channel description from metadata');
  assert.equal(profile.avatarUrl, 'https://yt3.googleusercontent.com/avatar-large=s900');
  assert.equal(profile.bannerUrl, 'https://yt3.googleusercontent.com/banner-large=w2120');
  assert.equal(profile.url, 'https://www.youtube.com/@kurzgesagt');
});

test('parseChannelProfile falls back to channel metadata and rejects bad IDs', () => {
  const data = profileFixture();
  delete data.header.pageHeaderRenderer.content.pageHeaderViewModel.title;
  delete data.header.pageHeaderRenderer.content.pageHeaderViewModel.image;
  delete data.metadata.channelMetadataRenderer.vanityChannelUrl;
  data.metadata.channelMetadataRenderer.avatar.thumbnails = [
    { url: 'https://evil.example/avatar.jpg' },
  ];
  const profile = parseChannelProfile(data);
  assert.equal(profile.title, 'Fallback title');
  assert.equal(profile.avatarUrl, '');
  assert.equal(profile.url, 'https://www.youtube.com/@kurzgesagt');
  assert.equal(profile.bannerUrl, 'https://yt3.googleusercontent.com/banner-large=w2120');

  assert.equal(parseChannelProfile({}), null);
  assert.equal(
    parseChannelProfile({
      metadata: { channelMetadataRenderer: { externalId: 'bad', title: 'Nope' } },
    }),
    null,
  );

  const blankTitle = profileFixture();
  blankTitle.metadata.channelMetadataRenderer.title = '';
  blankTitle.header.pageHeaderRenderer.content.pageHeaderViewModel.title = {};
  assert.equal(parseChannelProfile(blankTitle), null);
});

test('parseChannelVideoItems handles lockups, renderers, lives, upcoming and duplicates', () => {
  const data = {
    contents: [
      {
        lockupViewModel: {
          contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
          contentId: 'dQw4w9WgXcQ',
          metadata: {
            lockupMetadataViewModel: {
              title: { content: 'Lockup song' },
              metadata: {
                contentMetadataViewModel: {
                  metadataRows: [
                    {
                      metadataParts: [
                        { text: { content: '1.5B views' } },
                        { text: { content: '13 years ago' } },
                      ],
                    },
                  ],
                },
              },
            },
          },
        },
      },
      {
        videoRenderer: {
          videoId: 'jfKfPfyJRdk',
          title: { runs: [{ text: 'Live radio' }, { text: ' now' }] },
          publishedTimeText: { simpleText: 'Streamed 3 years ago' },
          viewCountText: { simpleText: '1M watching' },
          badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW' } }],
        },
      },
      {
        videoRenderer: {
          videoId: 'aaaaaaaaaaa',
          title: { simpleText: 'Regular upload' },
          publishedTimeText: { simpleText: '5 years ago' },
          viewCountText: { simpleText: '10K views' },
          upcomingEventData: { startTime: '2023-01-01T00:00:00Z' },
        },
      },
      {
        videoRenderer: {
          videoId: 'dQw4w9WgXcQ',
          title: { simpleText: 'Duplicate should be skipped' },
        },
      },
      { videoRenderer: { videoId: 'too-short', title: { simpleText: 'Invalid id' } } },
      { lockupViewModel: { contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST', contentId: 'PL123' } },
    ],
  };

  const items = parseChannelVideoItems(data);
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], {
    id: 'dQw4w9WgXcQ',
    title: 'Lockup song',
    relative: '13 years ago',
    viewsText: '1.5B views',
    liveNow: false,
    upcoming: false,
  });
  assert.equal(items[1].id, 'jfKfPfyJRdk');
  assert.equal(items[1].title, 'Live radio now');
  assert.equal(items[1].liveNow, true);
  assert.equal(items[1].upcoming, false);
  assert.equal(items[2].id, 'aaaaaaaaaaa');
  assert.equal(items[2].liveNow, false);
  assert.equal(items[2].upcoming, true);
});

test('parseChannelPage finds profile, items, and the Oldest chip continuation', () => {
  const data = profileFixture();
  data.contents = [
    { chipCloudChipRenderer: { text: { simpleText: 'Newest' }, navigationEndpoint: { continuationCommand: { token: 'NEWEST' } } } },
    { chipViewModel: { text: 'Oldest', tapCommand: { continuationCommand: { token: 'OLDEST_TOKEN' } } } },
    {
      videoRenderer: {
        videoId: 'dQw4w9WgXcQ',
        title: { simpleText: 'First upload' },
      },
    },
  ];
  const page = parseChannelPage(data);
  assert.equal(page.profile.id, CHANNEL_ID);
  assert.equal(page.latestItems.length, 1);
  assert.equal(page.latestItems[0].id, 'dQw4w9WgXcQ');
  assert.equal(page.oldestToken, 'OLDEST_TOKEN');
});

test('parseChannelContinuation reads next token and items from a continuation response', () => {
  const parsed = parseChannelContinuation({
    onResponseReceivedActions: [
      {
        appendContinuationItemsAction: {
          continuationItems: [
            {
              videoRenderer: {
                videoId: 'dQw4w9WgXcQ',
                title: { simpleText: 'Older upload' },
              },
            },
            {
              continuationItemRenderer: {
                continuationEndpoint: {
                  continuationCommand: { token: 'NEXT_PAGE_TOKEN' },
                },
              },
            },
          ],
        },
      },
    ],
  });
  assert.equal(parsed.token, 'NEXT_PAGE_TOKEN');
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].title, 'Older upload');
});

test('channel search pagination ignores filter-chip and header continuation tokens', () => {
  const data = {
    contents: {
      twoColumnSearchResultsRenderer: {
        primaryContents: {
          sectionListRenderer: {
            contents: [
              {
                itemSectionRenderer: {
                  contents: [
                    {
                      channelRenderer: {
                        channelId: channelId(3),
                        title: { simpleText: 'Results channel' },
                      },
                    },
                  ],
                },
              },
              {
                continuationItemRenderer: {
                  continuationEndpoint: {
                    continuationCommand: {
                      token: 'RESULTS_NEXT_PAGE',
                      request: 'CONTINUATION_REQUEST_TYPE_SEARCH',
                    },
                  },
                },
              },
            ],
          },
        },
      },
    },
    header: {
      searchHeaderRenderer: {
        chipBar: {
          chipCloudRenderer: {
            chips: [
              {
                chipCloudChipRenderer: {
                  navigationEndpoint: {
                    continuationCommand: { token: 'CHIP_FILTER_TOKEN_A' },
                  },
                },
              },
              {
                chipCloudChipRenderer: {
                  navigationEndpoint: {
                    continuationCommand: { token: 'CHIP_FILTER_TOKEN_B' },
                  },
                },
              },
            ],
          },
        },
      },
    },
  };

  const result = parseChannelSearchResponse(data);
  assert.equal(result.channels.length, 1);
  assert.equal(result.channels[0].id, channelId(3));
  assert.equal(result.token, 'RESULTS_NEXT_PAGE');
});

test('parseChannelSearchResponse reads channels and the next token from a continuation response', () => {
  const nextPage = {
    onResponseReceivedCommands: [
      {
        reloadContinuationItemsCommand: {
          continuationItems: [
            {
              twoColumnSearchResultsRenderer: {
                primaryContents: {
                  sectionListRenderer: {
                    contents: [
                      {
                        itemSectionRenderer: {
                          contents: [
                            {
                              channelRenderer: {
                                channelId: channelId(4),
                                title: { simpleText: 'Second page channel' },
                              },
                            },
                          ],
                        },
                      },
                      {
                        continuationItemRenderer: {
                          continuationEndpoint: {
                            continuationCommand: { token: 'RESULTS_PAGE_3' },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
      {
        reloadContinuationItemsCommand: {
          continuationItems: [
            {
              searchHeaderRenderer: {
                chipBar: {
                  chipCloudRenderer: {
                    chips: [
                      {
                        chipCloudChipRenderer: {
                          navigationEndpoint: {
                            continuationCommand: { token: 'TRAILING_CHIP_TOKEN' },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    ],
  };

  const result = parseChannelSearchResponse(nextPage);
  assert.equal(result.channels.length, 1);
  assert.equal(result.channels[0].title, 'Second page channel');
  assert.equal(result.token, 'RESULTS_PAGE_3');
});

test('parseChannelContinuation ignores header-chip tokens and keeps the pagination token', () => {
  const parsed = parseChannelContinuation({
    onResponseReceivedActions: [
      {
        appendContinuationItemsAction: {
          continuationItems: [
            {
              videoRenderer: {
                videoId: 'dQw4w9WgXcQ',
                title: { simpleText: 'Older upload' },
              },
            },
          ],
        },
      },
    ],
    header: {
      chipCloudRenderer: {
        chips: [
          {
            chipCloudChipRenderer: {
              navigationEndpoint: {
                continuationCommand: { token: 'CHIP_NOT_NEXT' },
              },
            },
          },
        ],
      },
    },
  });
  assert.equal(parsed.token, null);
  assert.equal(parsed.items.length, 1);
});

test('parseChannelSearchResponse extracts channels, largest avatar and continuation', () => {
  const idA = channelId(1);
  const idB = channelId(2);
  const data = {
    contents: [
      {
        channelRenderer: {
          channelId: idA,
          title: { simpleText: 'Channel One' },
          subscriberCountText: { simpleText: '@channelone' },
          videoCountText: { simpleText: '1.2M subscribers' },
          descriptionSnippet: { runs: [{ text: 'Science ' }, { text: 'videos' }] },
          thumbnail: {
            thumbnails: [
              { url: 'https://yt3.ggpht.com/one=s88' },
              { url: 'https://yt3.ggpht.com/one=s176' },
            ],
          },
        },
      },
      {
        channelRenderer: {
          channelId: idA,
          title: { simpleText: 'Duplicate channel' },
        },
      },
      {
        channelRenderer: {
          channelId: idB,
          title: { simpleText: 'Channel Two' },
        },
      },
      { channelRenderer: { channelId: 'invalid', title: { simpleText: 'Bad id' } } },
      {
        continuationItemRenderer: {
          button: {
            buttonRenderer: {
              command: { continuationCommand: { token: 'CHANNEL_SEARCH_NEXT' } },
            },
          },
        },
      },
    ],
  };

  const result = parseChannelSearchResponse(data);
  assert.equal(result.token, 'CHANNEL_SEARCH_NEXT');
  assert.equal(result.channels.length, 2);
  assert.deepEqual(result.channels[0], {
    id: idA,
    title: 'Channel One',
    handle: '@channelone',
    subscribersText: '1.2M subscribers',
    description: 'Science videos',
    avatarUrl: 'https://yt3.ggpht.com/one=s176',
  });
  assert.equal(result.channels[1].id, idB);
  assert.equal(result.channels[1].avatarUrl, '');
});

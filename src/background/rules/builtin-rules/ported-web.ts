// Ported effective webpage DOM/CSS translation rules compiled from latest 2026 public ruleset.
// Every rule strictly conforms to Rule / validateRule() with zero empty-shell entries.
import type { Rule } from "../../../shared/types";

export const portedWebRules = [
  {
    "id": "v1-spacebattles-library",
    "matches": [
      "https://forums.spacebattles.com/library/*"
    ],
    "additionalExtraBlockSelectors": [
      ".structItem-tagBlock > a.tagItem"
    ]
  },
  {
    "id": "v1-windhawk",
    "matches": [
      "*://windhawk.net/mods*"
    ],
    "additionalAtomicBlockSelectors": [
      "[data-testid=\"mod-card-title\"]",
      "[data-testid=\"mod-card-title\"] > span"
    ],
    "additionalInjectedCss": [
      "[data-testid=\"mod-card-title\"] + .imt-target > br { display: none !important; }"
    ]
  },
  {
    "id": "v1-babelr-render",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      ".babelR-offline-render"
    ],
    "excludeSelectors": [
      ".babelR-offline-reflow-container",
      ".babelR-offline-preserve-container"
    ]
  },
  {
    "id": "v1-picscheme",
    "matches": [
      "*://picscheme.org/*",
      "*://www.picscheme.org/*"
    ],
    "additionalExcludeSelectors": [
      "header nav",
      "#mobile_menu"
    ]
  },
  {
    "id": "v1-shopee",
    "matches": [
      "*://seller.shopee.*/*",
      "*://shopee.*/*"
    ],
    "likePreSelectors": [
      "CODE"
    ],
    "additionalInjectedCss": [
      ".WBVL_7, .ellipsis-content {-webkit-line-clamp:unset!important;}"
    ],
    "isTransformPreTagNewLine": true,
    "excludeTagsRemove": [
      "PRE"
    ],
    "stayOriginalTagsRemove": [
      "CODE"
    ]
  },
  {
    "id": "v1-shopee-webchat",
    "matches": [
      "*://seller.shopee.*/webchat/*"
    ],
    "additionalInjectedCss": [
      ".ReactVirtualized__Grid__innerScrollContainer:has(> div pre) { height: auto !important; max-height: none !important; overflow: visible !important; }",
      ".ReactVirtualized__Grid__innerScrollContainer:has(> div pre) > div { position: relative !important; top: auto !important; height: auto !important; }"
    ]
  },
  {
    "id": "v1-fanbox",
    "matches": [
      "*://*.fanbox.cc/*"
    ],
    "additionalMutationExcludeSelectors": [
      "[class^='Body__PostBodyText']"
    ],
    "likePreSelectors": [
      "[class^='Body__PostBodyText']"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-fenoxo",
    "matches": [
      "*://www.fenoxo.com/*"
    ],
    "likePreSelectors": [
      ".mainText"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-wikipedia",
    "matches": [
      "*://*.wikipedia.org/*"
    ],
    "excludeSelectors": [
      ".mw-editsection",
      ".mw-cite-backlink",
      "#p-lang-btn",
      "#right-navigation",
      "#p-associated-pages",
      ".vector-header"
    ],
    "additionalExcludeSelectors": [
      ".lazy-image-placeholder"
    ],
    "stayOriginalSelectors": [
      ".chemf",
      ".mwe-math-element",
      "[role=math]",
      ".nowrap"
    ],
    "extraInlineSelectors": [
      ".chemf",
      ".mwe-math-element",
      "[role=math]",
      ".nowrap"
    ],
    "additionalInjectedCss": [
      ".imt-target { display: block !important; }",
      ".mwe-popups-extract {max-height:unset!important;height:unset!important;}",
      ".imt-target {content-visibility:auto;}",
      ".no-article-text-sister-projects li { height:unset; }"
    ],
    "paragraphMinTextCount": 4
  },
  {
    "id": "v1-twitter",
    "matches": [
      "*://twitter.com/*",
      "*://mobile.twitter.com/*",
      "*://tweetdeck.twitter.com/*",
      "*://pro.twitter.com/*",
      "*://platform.twitter.com/embed*",
      "*://x.com/*",
      "*://mobile.x.com/*",
      "*://tweetdeck.x.com/*",
      "*://pro.x.com/*",
      "*://platform.x.com/embed*"
    ],
    "excludeMatches": [
      "*://twitter.com/i/premium_sign_up*",
      "*://twitter.com/settings/subscription*",
      "*://twitter.com/jobs/*",
      "*://x.com/i/premium_sign_up*",
      "*://x.com/settings/subscription*",
      "*://x.com/settings/account*",
      "*://x.com/jobs/*",
      "*://x.com/*/tos*",
      "*://x.com/*/privacy*",
      "*://x.com/account/access*",
      "*://x.com/i/account_analytics*",
      "*://x.com/i/chat*",
      "*://x.com/settings*"
    ],
    "selectors": [
      "[data-testid='tweetText']",
      "[data-testid='tweet'] [class='css-175oi2r r-13awgt0 r-eqz5dr r-iphfwy r-3o4zer r-ttdzmv']",
      "[data-testid='tweet'] .css-175oi2r span",
      "[data-testid='card.layoutSmall.detail'] > div:nth-child(2)",
      "[data-testid='developerBuiltCardContainer'] > div:nth-child(2)",
      "[data-testid='card.layoutLarge.detail'] > div:nth-child(2)",
      "[data-testid='cellInnerDiv'] div[data-testid='UserCell'] > div> div:nth-child(2)",
      "[data-testid='UserDescription']",
      "[data-testid='HoverCard'] div[dir=auto]",
      "[data-testid='HoverCard'] span[dir=auto]",
      "[data-testid='HoverCard'] [role='dialog'] div[dir=ltr]",
      "[data-base-ui-portal] > [data-open][data-side][role='presentation'] > [data-open][data-base-ui-focusable] .line-clamp-3[dir=auto]",
      "[data-testid='birdwatch-pivot'] div[dir=ltr]",
      "[data-testid='twitterArticleReadView']",
      "[data-testid='UserCell'] [class='css-1jxf684 r-bcqeeo r-1ttztb7 r-qvutc0 r-poiln3']",
      "[data-testid='inlinePrompt']",
      "[data-testid=primaryColumn] [class='css-175oi2r r-kzbkwu r-3pj75a'] > div > span[class='css-1jxf684 r-bcqeeo r-1ttztb7 r-qvutc0 r-poiln3']",
      "[style*='-webkit-line-clamp']",
      ".tweet-text",
      ".js-quoted-tweet-text",
      "[aria-label='Grok']",
      "[role=dialog]",
      "[class='css-175oi2r r-1awozwy r-13awgt0 r-1rnoaur r-13qz1uu']",
      "[class='css-175oi2r r-kemksi r-1kqtdi0 r-1q9bdsx r-1phboty r-rs99b7 r-1udh08x r-13qz1uu']",
      "[class='css-175oi2r r-uef6q5 r-dnmrzs r-97e31f r-13qz1uu r-13awgt0 r-dgnwoc r-1me0s30 r-t3sqpr r-1dqxon3']",
      "[class='css-901oao css-16my406 r-poiln3 r-bcqeeo r-qvutc0']",
      "[class='css-g5y9jx r-16y2uox r-1wbh5a2 r-1habvwh'] .css-g5y9jx [data-testid=primaryColumn] [aria-label*='Grok'] [class='css-g5y9jx r-1awozwy r-16lk18l r-13qz1uu'] [class='css-146c3p1 r-bcqeeo r-1ttztb7 r-qvutc0 r-37j5jr r-rjixqe r-16dba41 r-imh66m']",
      "[class='css-g5y9jx r-16y2uox r-1wbh5a2 r-1habvwh'] .css-g5y9jx [data-testid=primaryColumn] [aria-label*='Grok'] [class='css-146c3p1 r-bcqeeo r-1ttztb7 r-qvutc0 r-37j5jr r-16dba41 r-imh66m r-1kt6imw r-dnmrzs']",
      "span[class='css-1jxf684 r-bcqeeo r-1ttztb7 r-qvutc0 r-poiln3 r-n6v787 r-1cwl3u0']",
      ".font-chirp.text-body.font-normal",
      "article h1,article .x-article-body",
      "[data-navigation-stop] > article > div > div > div[dir='auto'].text-lead.text-primary.whitespace-pre-wrap",
      "[data-navigation-stop] > article > div > div > div > div[dir='auto'].text-body.text-primary.whitespace-pre-wrap"
    ],
    "additionalExcludeSelectors": [
      "[aria-describedby][role=button]",
      "header",
      "[data-testid='radioGroupplayback_rate'] div",
      "[data-testid='userFollowIndicator']",
      "[class='css-901oao r-14j79pv r-37j5jr r-n6v787 r-16dba41 r-1cwl3u0 r-bcqeeo r-qvutc0']",
      "[class='css-175oi2r r-1wbh5a2 r-dnmrzs']",
      "[aria-label=Grok] button",
      "[aria-label=Grok] [style*='rgb(89, 93, 98)']",
      "[aria-label=Grok] .r-uho16t",
      "[data-testid=User-Name],[data-testid=UserProfileHeader_Items]",
      "[data-testid=socialContext]",
      "[data-testid=tweet-text-show-more-link]",
      "[aria-label=Grok] [class='css-175oi2r r-1habvwh r-vqp9x9 r-1q9bdsx r-1loqt21 r-9njtsq r-1wtj0ep r-nsbfu8 r-xbdcod r-13c7hvr'] > div:last-child",
      "[role='tab']",
      "[data-testid=hoverCardParent] [role=menuitem]",
      "[data-testid=sidebarColumn]",
      "h2[role=heading]",
      "[class='css-175oi2r r-1awozwy r-18u37iz r-1wtj0ep r-6gpygo'],[class='css-175oi2r r-1d09ksm r-18u37iz r-1wbh5a2 r-1471scf'],[class='css-175oi2r r-1kbdv8c r-18u37iz r-1wtj0ep r-1ye8kvj r-1s2bzr4']",
      ".imt-caption-container *",
      "[data-testid=videoComponent]"
    ],
    "additionalStayOriginalSelectors": [
      "[data-testid=\"tweetText\"] a",
      "[data-navigation-stop] > article > div > div > div[dir='auto'].text-lead.text-primary.whitespace-pre-wrap a[href]",
      "[data-navigation-stop] > article > div > div > div > div[dir='auto'].text-body.text-primary.whitespace-pre-wrap a[href]",
      "[data-testid='UserDescription'] a",
      "[data-testid='HoverCard'] a",
      "[data-testid='UserCell'] a",
      "[data-testid='birdwatch-pivot'] a",
      ".DocsMarkdown--link-external-icon"
    ],
    "extraInlineSelectors": [
      "[data-testid=\"tweetText\"] div.r-xoduu5",
      "[data-testid=\"tweetText\"] span",
      "[data-testid=\"UserDescription\"] div",
      "[data-testid='HoverCard'] div[dir=auto] div",
      "[data-testid='HoverCard'] span[dir=auto] div"
    ],
    "additionalExtraBlockSelectors": [
      "[data-testid=\"tweetText\"] div.r-6koalj"
    ],
    "likePreSelectors": [
      "[data-testid=longformRichTextComponent] .longform-unstyled span[data-text]",
      "[data-navigation-stop] > article > div > div > div[dir='auto'].text-lead.text-primary.whitespace-pre-wrap",
      "[data-navigation-stop] > article > div > div > div > div[dir='auto'].text-body.text-primary.whitespace-pre-wrap"
    ],
    "additionalInjectedCss": [
      "[data-testid='card.layoutLarge.detail'] > div:nth-child(2) {-webkit-line-clamp: unset!important;}",
      "[data-testid='card.layoutSmall.detail'] > div:nth-child(2) {-webkit-line-clamp: unset!important;}",
      "[data-testid='tweetText'], [style*='-webkit-line-clamp'] {-webkit-line-clamp: unset!important;}",
      "[role=dialog] [style*='webkit-line-clamp'] {-webkit-line-clamp: unset!important;}",
      ".r-h9hxbl {width:unset;}",
      "[aria-label=Grok] [data-testid=ScrollSnap-SwipeableList] [role=presentation] > div > div { max-height: unset !important; }",
      ".css-9pa8cd.imt-img {top: 50%!important;left: 50%!important;transform: translate(-50%, -50%)!important;position:absolute!important;height:unset!important;object-fit: cover !important;}"
    ],
    "isTranslateTitle": false,
    "paragraphMinTextCount": 2,
    "blockMinTextCount": 0,
    "enableRichTranslate": true,
    "isTransformPreTagNewLine": true,
    "advanceTransformPreTagNewLine": true,
    "excludeSelectorsRegexes": {
      "[data-testid='tweetText'] span": [
        "^[0-9a-zA-Z]{30,}$"
      ]
    }
  },
  {
    "id": "v1-zoom-asu",
    "matches": [
      "*://*.zoom.us/rec/*"
    ],
    "additionalExcludeSelectors": [
      ".player-share .video-js"
    ],
    "additionalMutationExcludeSelectors": [
      ".player-share .video-js *"
    ]
  },
  {
    "id": "v1-zoom",
    "matches": [
      "*://*.zoom.us/*"
    ],
    "additionalExcludeSelectors": [
      ".live-transcription-subtitle__box"
    ],
    "additionalExtraInlineSelectors": [
      ".live-transcription-subtitle__item"
    ],
    "additionalMutationExcludeSelectors": [
      ".live-transcription-subtitle__box *"
    ]
  },
  {
    "id": "v1-team",
    "matches": [
      "*://teams.live.com/*",
      "*://teams.microsoft.com/*",
      "*://teams.cloud.microsoft/*"
    ],
    "additionalExcludeSelectors": [
      ".ui-box .ui-box[class='ui-box']",
      "[data-tid='author']",
      ".fui-ChatMessageCompact__author"
    ],
    "additionalStayOriginalSelectors": [
      "span[title][style='min-width: 20px; height: 20px;']"
    ],
    "additionalExtraInlineSelectors": [
      "[data-tid='closed-caption-text']"
    ],
    "additionalMutationExcludeSelectors": [
      ".ui-box .ui-box[class='ui-box'] *"
    ]
  },
  {
    "id": "v1-googlemeet",
    "matches": [
      "*://meet.google.com/*"
    ],
    "additionalExcludeSelectors": [
      ".iOzk7[jsname='dsyhDe']",
      ".ygicle.VbkSUe"
    ],
    "additionalExtraInlineSelectors": [
      ".ygicle.VbkSUe"
    ],
    "additionalMutationExcludeSelectors": [
      ".iOzk7[jsname='dsyhDe'] *"
    ]
  },
  {
    "id": "v1-openrouter",
    "matches": [
      "*://openrouter.ai/*"
    ],
    "additionalExcludeSelectors": [
      ".line-clamp-1.text-lg",
      ".text-muted-foreground.text-sm.col-span-4.text-right",
      "div[title='Tokens this week']",
      ".text-green-600.font-medium",
      ".text-xl.text-slate-11",
      "button[role='tab']",
      "[data-badge-type=http-method]",
      "div[role='region'] > div > ul"
    ],
    "additionalInjectedCss": [
      "button.text-primary-foreground { height: 100%;white-space: normal;word-wrap: break-word; }"
    ]
  },
  {
    "id": "v1-polymarket",
    "matches": [
      "*://polymarket.com/*"
    ],
    "additionalExcludeSelectors": [
      "number-flow-react",
      "button",
      "a.inline-flex"
    ],
    "additionalInjectedCss": [
      "div[data-index] p.decoration-2 {-webkit-line-clamp:unset;}",
      "div[data-index] .items-start.relative.gap-2.px-3.flex.w-full {height:unset; max-height:unset;}",
      "div[data-index] .absolute.w-full {overflow:scroll;}"
    ],
    "translationOnlySelectors": [
      "div[data-index] p.decoration-2"
    ]
  },
  {
    "id": "v1-hoyolab",
    "matches": [
      "*://www.hoyolab.com/*"
    ],
    "excludeSelectors": [
      ".reply-card__nickname",
      ".mhy-user-card__name",
      ".mhy-account-title__name"
    ],
    "additionalExtraBlockSelectors": [
      ".reply-card__content__detail p:first-child",
      ".reply-card-inner-reply__content > p:first-child"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-cbc-gem-text-track",
    "matches": [
      "*://gem.cbc.ca/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-chatter.hume.ai",
    "matches": [
      "*://chatter.hume.ai/*"
    ],
    "additionalExtraInlineSelectors": [
      "[class*=' flex-wrap'] > span"
    ]
  },
  {
    "id": "v1-threads",
    "matches": [
      "*://www.threads.net/*",
      "*://www.threads.com/*"
    ],
    "additionalExcludeSelectors": [
      ".x6s0dn4.x40hh3e.xrvj5dj.xxfwaov",
      ".xpvyfi4.x1xdureb.x1agbcgv,.xqcrz7y.x1xdureb.x1agbcgv",
      ".xpvyfi4.x1npkx4u.x1ms6mhf",
      ".x6s0dn4.x78zum5.xl56j7k.xezivpi",
      ".x6s0dn4.xfex06f.x78zum5.xl56j7k",
      ".x78zum5.xdt5ytf.x1iyjqo2.xl56j7k.x1r0jzty"
    ],
    "stayOriginalSelectors": [
      ".x1rg5ohu",
      ".xat24cr.xdj266r a"
    ],
    "additionalInjectedCss": [
      "span, .x569fbc { max-height:unset;-webkit-line-clamp:unset;height:unset;white-space:unset; }"
    ]
  },
  {
    "id": "v1-stackoverflow",
    "matches": [
      "*://stackoverflow.com/*",
      "*://*.stackexchange.com/*",
      "*://superuser.com/*",
      "*://askubuntu.com/*",
      "*://serverfault.com/*"
    ],
    "additionalExcludeSelectors": [
      ".votecell",
      "header",
      "#footer",
      "#question-header + div",
      "div.postcell div.mb0",
      "div[id^=comments-link-]",
      "#answers-header",
      ".new-post-login",
      ".form-submit",
      "a[href='/questions/ask']",
      "#left-sidebar",
      "a.comment-user",
      "span.comment-date",
      "div.s-prose.js-post-body + div",
      ".bottom-notice",
      "div[data-campaign-name=stk]",
      ".s-post-summary--stats",
      ".s-post-summary--meta"
    ],
    "additionalExtraBlockSelectors": [
      "span.comment-copy"
    ],
    "additionalInjectedCss": [
      ".s-post-summary--content-excerpt { -webkit-line-clamp:unset; }"
    ],
    "paragraphMinTextCount": 4
  },
  {
    "id": "v1-appledeveloper",
    "matches": [
      "*://developer.apple.com/documentation/*"
    ],
    "selectors": [
      ".container",
      "h3.title",
      "div.content"
    ],
    "additionalExcludeSelectors": [
      ".vue-recycle-scroller"
    ]
  },
  {
    "id": "v1-hackernews",
    "matches": [
      "*://news.ycombinator.com/*"
    ],
    "excludeMatches": [
      "https://news.ycombinator.com/submit",
      "https://news.ycombinator.com/newsfaq.html",
      "https://news.ycombinator.com/newsguidelines.html",
      "https://news.ycombinator.com/security.html"
    ],
    "selectors": [
      ".titleline > a",
      ".comment > .commtext",
      ".toptext",
      "a.hn-item-title",
      ".hn-comment-text",
      ".hn-story-title"
    ],
    "excludeSelectors": [
      ".reply",
      ".comhead",
      ".subtext"
    ],
    "additionalInjectedCss": [
      ".imt-target {content-visibility:auto;}"
    ]
  },
  {
    "id": "v1-quora",
    "matches": [
      "*://*.quora.com/*",
      "*://quora.com/*"
    ],
    "excludeSelectors": [
      ".dom_annotate_multifeed_bundle_AskQuestionPromptBundle",
      ".dom_annotate_feed_switcher",
      "[class='q-box qu-py--small qu-color--gray_light']",
      "[class='q-box spacing_log_answer_header']",
      "[class='q-box qu-flex--auto']",
      "[class='q-text qu-dynamicFontSize--small qu-mt--small qu-color--gray_light qu-passColorToLinks']",
      ".AnswerFooter___StyledFlex-sc-2xbo88-0",
      "[class='q-box qu-mb--small']",
      "button.q-click-wrapper",
      "[class='q-text qu-dynamicFontSize--tiny qu-pb--tiny qu-mt--small qu-color--gray_light qu-passColorToLinks']",
      "[class='q-text qu-dynamicFontSize--tiny qu-mt--small qu-color--gray_light qu-passColorToLinks']",
      ".qt_read_more",
      "[class='q-flex qu-alignItems--flex-start']",
      "[class='q-box qu-pl--tiny']"
    ],
    "additionalExcludeSelectors": [
      ".qu-zIndex--action_bar"
    ],
    "additionalInjectedCss": [
      ".qu-truncateLines--3 { -webkit-line-clamp: unset; }"
    ]
  },
  {
    "id": "v1-oldreddit",
    "matches": [
      "*://old.reddit.com/*/.compact*",
      "*://old.reddit.com/.compact*",
      "*://www.reddit.com/*/.compact*",
      "*://www.reddit.com/.compact*"
    ],
    "selectors": [
      ".title > a",
      ".usertext-body"
    ]
  },
  {
    "id": "v1-otheroldreddit",
    "matches": [
      "*://old.reddit.com/*"
    ],
    "selectors": [
      "p.title > a",
      "[role=main] .md-container",
      ".media-gallery .usertext",
      ".expando .usertext",
      ".res-expando-box .md"
    ]
  },
  {
    "id": "v1-redditlist",
    "matches": [
      "https://www.reddit.com/r/*/comments/*/*",
      "https://www.reddit.com/",
      "https://www.reddit.com/hot/",
      "https://www.reddit.com/new/",
      "https://www.reddit.com/top/"
    ],
    "excludeMatches": [
      "https://www.reddit.com/r/*/wiki/*"
    ],
    "selectors": [
      "h1",
      ".PostHeader__post-title-line",
      "[data-click-id=body] h3",
      "[data-click-id=background] h3",
      "[data-testid=comment]",
      "[data-adclicklocation='title'] h3",
      "[data-adclicklocation=media]",
      "[data-testid='post-title-text']",
      ".PostContent",
      ".post-content",
      ".Comment__body",
      "faceplate-batch .md",
      "[slot=comment]",
      ".RichTextJSON-root",
      "[slot=title]",
      "[slot=text-body]",
      "p.title > a",
      "[role=main] .md-container",
      ".room-message-text",
      ".crosspost-title",
      "div.md[id^=t3_]",
      ".pt-md"
    ],
    "additionalExcludeSelectors": [
      "shreddit-comment-action-row",
      "faceplate-hovercard"
    ],
    "additionalInjectedCss": [
      "div.XPromoBottomBar { display:none }",
      "[class*='line-clamp'] { -webkit-line-clamp: unset }",
      "a.pointer-events-none { pointer-events: unset }",
      "a.absolute.inset-0 { inset: unset !important; }"
    ]
  },
  {
    "id": "v1-reddit",
    "matches": [
      "*://www.reddit.com/*"
    ],
    "excludeMatches": [
      "https://www.reddit.com/r/*/wiki/*",
      "https://www.reddit.com/settings/*",
      "https://www.reddit.com/message/sent/*"
    ],
    "selectors": [
      "#search-results-tab-slot",
      "h1",
      ".PostHeader__post-title-line",
      "[data-click-id=body] h3",
      "[data-click-id=background] h3",
      "[data-testid=comment]",
      "[data-adclicklocation='title'] h3",
      "[data-testid='post-title-text']",
      "[data-testid=search-subreddit-desc-text]",
      "[slot=comment]",
      "[data-adclicklocation=media]",
      ".PostContent",
      ".post-content",
      ".Comment__body",
      "faceplate-batch .md",
      "[slot=text-body]",
      "p.title > a",
      "[role=main] .md-container",
      "#-post-rtjson-content",
      ".RichTextJSON-root",
      "[slot='title']",
      ".room-message-text",
      "[source=re_reddit] div > a.text-neutral-content-weak",
      "#response-container",
      "#streaming-response",
      "[noun='recommendation']",
      "#subgrid-container h1, #subgrid-container h2",
      ".i18n-subreddit-description",
      "#response-container_streaming",
      "search-telemetry-tracker > a.text-neutral-content-strong",
      "span[data-testid='guides-title']",
      ".rendererd-rtjson > p",
      "community-recommendation p"
    ],
    "excludeSelectors": [
      ".text-neutral-content-weak"
    ],
    "additionalInjectedCss": [
      "div.XPromoBottomBar { display:none }",
      "[class*='line-clamp'] { -webkit-line-clamp: unset }"
    ],
    "paragraphMinTextCount": 5
  },
  {
    "id": "v1-angel",
    "matches": [
      "*://www.angel.com/*"
    ],
    "additionalExcludeSelectors": [
      ".bmpui-subtitle-position-vtt *"
    ],
    "additionalMutationExcludeSelectors": [
      ".bmpui-subtitle-position-vtt *"
    ]
  },
  {
    "id": "v1-reuters",
    "matches": [
      "*://www.reuters.com/*"
    ],
    "excludeSelectors": [
      "[promotext]",
      "[data-testid=Leaderboard]",
      "[data-testid=HomeTickerV2]",
      "[data-testid=SiteFooter]",
      "[class^=refinitiv-promo-bar__container]",
      "[data-testid=ResponsiveAdSlot]"
    ]
  },
  {
    "id": "v1-npmjs",
    "matches": [
      "https://www.npmjs.com/package/*"
    ],
    "selectors": [
      "#tabpanel-readme > div:first-child"
    ]
  },
  {
    "id": "v1-github",
    "matches": [
      "*://github.com/*"
    ],
    "excludeMatches": [
      "https://github.com/*/*/settings",
      "https://github.com/*/*/settings/*",
      "https://github.com/settings/*",
      "https://github.com/sponsors/*",
      "https://github.com/readme/*",
      "https://github.com/readme/",
      "https://github.com/features/*",
      "https://github.com/codespaces",
      "https://github.com/customer-stories/*",
      "https://github.com/signup",
      "https://github.com/login",
      "https://github.com/marketplace",
      "https://github.com/github-copilot*",
      "https://github.com/collections*",
      "https://github.com/resources/events*",
      "https://github.com/pricing*"
    ],
    "selectors": [
      "h1",
      "[aria-label=Issues] .markdown-title",
      "[aria-labelledby=discussions-list] .markdown-title",
      "h3 .markdown-title",
      ".markdown-body",
      ".Layout-sidebar p",
      "div > span.search-match",
      "li.repo-list-item p",
      "#responsive-meta-container p",
      "article p",
      "feed-container article ul li a span",
      "feed-container article .FormControl-caption",
      "div.repo-description p",
      "[itemprop=description]",
      ".integrations-auth-wrapper",
      ".new-feed-onboarding-notice",
      "article section[aria-label='card content'] > div > div > div  > div:nth-child(2)",
      ".js-notice h2, .js-notice p",
      "html:has(> head > meta[name='route-pattern'][content='/']) body.logged-in #dashboard .news react-partial h2[class^='title___']",
      ".TimelineItem-body a span, .TimelineItem-body a div, .TimelineItem-body form span, .TimelineItem-body form div",
      "[role=\"navigation\"] p",
      "[data-testid=\"commit-row-item\"] h4",
      ".font-mktg",
      ".search-title,.search-match",
      ".pinned-item-desc",
      "#repo-content-turbo-frame .markdown-title",
      "[app-name='blackbird-search'] [data-hpc='true']",
      ".topic-box > a > p:nth-of-type(2)",
      "main a[href^='/topics/'] > p",
      "[data-testid=\"listitem-title-link\"]",
      "#repo-content-turbo-frame p",
      "#repo-content-turbo-frame h4",
      "main div[class^='QuickSetupBox-module_'][class$='_QuickSetup'] > div[class^='QuickSetupBox-module_'][class*='_Header'] > :is(h3, p)",
      "main div[class^='QuickSetupBox-module_'][class$='_QuickSetup'] div[class^='GitCommandsBlock-module_'][class$='_CommandRow'] > h3",
      "[aria-label=\"card content\"] .flex-column > div:nth-child(2)",
      "[class*=TitleHeader]",
      ".bpDald",
      ".discussion-title",
      ".copilotPreview__footer",
      ".heading-element",
      ".js-feed-item-component h3 a[data-hovercard-type=pull_request]",
      "[aria-labelledby=outline-id] nav",
      "[data-testid='issue-pr-title-link']",
      "[data-testid='issue-listitem-title-link']",
      "div.user-profile-bio",
      "div.news > div.js-notice",
      "#memex-project-view-root a [class^='prc-Text-Text']",
      "[class^=OverviewContent] [class*=DirectoryRichtextContent]",
      "[id^=pullrequestreview]",
      "[class^='ChatMessage']",
      "a[data-hovercard-type='issue']",
      "[class*=prc-FormControl] > [class*=prc-Text], [class*=prc-FormControl] [class*=prc-FormControl-LabelContainer] [class*=prc-Text]",
      "[data-testid='beginners-playlist-section']",
      "[data-testid='getting-started-checklist-section']",
      "[data-testid='docs-section']",
      "[data-testid='recommendations-section']",
      ".Layout-main react-partial pre",
      ".feed-item-content section[data-view-component] [class='flex-1 d-flex flex-column'] div:nth-child(2)",
      "#org-new-form",
      ".trial-info-large",
      ".dfd-trial__container-form",
      "dialog-helper",
      ".blankslate-heading",
      "main .blankslate.blankslate-narrow > h3",
      "main .blankslate.blankslate-narrow > p",
      ".activity-overview-box",
      "#spaces-list",
      "[class*='ContentView-module__serviceDescription']",
      ".BannerDescription",
      "copilot-user-settings",
      "h2:has(~ copilot-user-settings)",
      "div:has(~ copilot-user-settings)",
      "[class='f4 color-fg-muted col-md-6 mx-auto']",
      "[class='col-lg-9 position-relative pr-lg-5 mb-6 mr-lg-5']",
      "[class*='IssueIndexPage-module__middlePaneGrid'] div[class='p-4 text-center rounded-2 border color-border-muted']",
      "[class*='ModelsPlaygroundRoute-module__playgroundContainer']",
      "article [class='f6 color-fg-muted mt-1']"
    ],
    "additionalExcludeSelectors": [
      "[data-test-selector='commit-tease-commit-message']",
      "[data-test-selector='create-branch.developmentForm']",
      "div.Box-header.position-relative",
      "div.blob-wrapper-embedded",
      "div.Box.Box--condensed.my-2",
      "div.jp-CodeCell",
      "[aria-label=\"Account\"] .markdown-title",
      ".js-repos-container .markdown-title",
      "a.anchor",
      "div.file-navigation + div.Box",
      "[data-testid^='breadcrumbs']",
      "[data-ga-click*=Star]",
      "div.vcard-names-container",
      "div.js-disable-context-menu",
      ".BorderGrid-cell a[role='link']",
      ".BorderGrid-cell .topic-tag-link",
      "table[class*='Table-module__Box']",
      ".author,.assignee",
      ".blob-code",
      ".timeline-comment-header",
      ".review-thread-reply",
      ".codeRepository",
      "[title='Label: Private']",
      "[aria-label*='language']:not(li:has([data-testid='issue-listitem-title-link']))",
      ".js-suggested-changes-blob.diff-view",
      "h1[data-component=PH_Title] span[class*='issueNumberText']",
      "[data-testid=list-row-repo-name-and-number]"
    ],
    "additionalStayOriginalSelectors": [
      ".issue-link",
      ".markdown-body a[data-hovercard-type]"
    ],
    "atomicBlockSelectors": [
      "[itemprop=description]"
    ],
    "extraInlineSelectors": [
      "g-emoji",
      "a.anchor"
    ],
    "additionalExtraBlockSelectors": [
      "bdi"
    ],
    "mutationExcludeSelectors": [
      ".react-blob-sticky-header *"
    ],
    "additionalInjectedCss": [
      ".bpDald, .discussion-title {-webkit-line-clamp:unset!important;}",
      "li>div[class*='Box-sc'], div[class*='Box-sc']>button[class*='prc-Token-TokenBase'], li[class*='card-label-module']>button[class*='prc-Token-TokenBase'] {height:unset!important;}",
      "#memex-project-view-root [class*=table-row__StyledTableRow-sc], #memex-project-view-root [class*=base-cell-module__Box] {height:unset!important;}",
      "[class*='GridCard-module__description'] {-webkit-line-clamp: unset;}",
      ".TimelineItem-body .Link--primary { -webkit-line-clamp: unset; }"
    ],
    "stayOriginalTags": [
      "CODE",
      "TT",
      "G-EMOJI",
      "IMG",
      "SUP",
      "SUB"
    ],
    "enableRichTranslate": true,
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-github-blog",
    "matches": [
      "*://github.blog/*"
    ],
    "injectedCss": [
      "font {word-break: break-all !important;}"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-githubnotebook",
    "matches": [
      "*://notebooks.githubusercontent.com/*"
    ],
    "excludeSelectors": [
      "div.jp-CodeCell"
    ]
  },
  {
    "id": "v1-rmit",
    "matches": [
      "*://www.rmit.edu.au/*"
    ],
    "injectedCss": [
      ".colfeature-content {height:unset!important;}"
    ]
  },
  {
    "id": "v1-mfacebook",
    "matches": [
      "*://m.facebook.com/*"
    ],
    "selectors": [
      "div[dir=auto][style]",
      "div[dir=auto][class]",
      "span[lang]",
      "[data-pagelet=BizInboxMessengerMessageListContainer] span",
      "[data-pagelet=BizInboxContextCardDetail] span",
      "[data-type=container][data-mcomponent=MContainer][class='m displayed'] .native-text",
      "[data-mcomponent=ServerTextArea] .native-text"
    ],
    "additionalExcludeSelectors": [
      "[data-ad-comet-preview=message] [role=button]",
      "[role=button]"
    ],
    "injectedCss": [
      ".native-text.rslh {line-height:unset!important;}"
    ],
    "translationMode": "translation"
  },
  {
    "id": "v1-facebook",
    "matches": [
      "*://*.facebook.com/*"
    ],
    "excludeMatches": [
      "*://www.facebook.com/business/*",
      "*://business.facebook.com/*",
      "*://www.facebook.com/help*",
      "*://www.facebook.com/settings*",
      "*://www.facebook.com/ads/library/*",
      "*://developers.facebook.com/*",
      "*://www.facebook.com/v20.0/plugins/*",
      "*://www.facebook.com/support*",
      "*://www.facebook.com/terms*",
      "*://www.facebook.com/privacy*"
    ],
    "selectors": [
      "div[dir=auto][style]",
      "div[dir=auto][class]",
      "span[lang]",
      "[data-pagelet=BizInboxMessengerMessageListContainer] span",
      "[data-pagelet=BizInboxContextCardDetail] span",
      ".xod5an3",
      "[class='x1i10hfl xjbqb8w x1ejq31n xd10rxx x1sy0etr x17r0tee x972fbf xcfux6l x1qhh985 xm0m39n x9f619 x1ypdohk xt0psk2 xe8uvvx xdj266r x11i5rnm xat24cr x1mh8g0r xexx8yu x4uap5 x18d9i69 xkhd6sd x16tdsg8 x1hl2dhg xggy1nq x1a2a7pz x1sur9pj xkrqix3 xzsf02u x1pd3egz']",
      "#PNG_EXPORT",
      ".fb_content.clearfix",
      "[role='main']",
      "[role='region']",
      "[role='presentation']",
      "form#platformDialogForm"
    ],
    "additionalExcludeSelectors": [
      "[data-ad-comet-preview=message] [role=button]",
      "object[type='nested/pressable']",
      "[data-ad-rendering-role=profile_name]"
    ],
    "additionalInjectedCss": [
      "._4ik4._4ik5 {max-height:unset!important;}",
      ".native-text.rslh {line-height:unset!important;}"
    ]
  },
  {
    "id": "v1-facebookv20videoplugin",
    "matches": [
      "*://www.facebook.com/v20.0/plugins/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-youtubemobile",
    "matches": [
      "*://m.youtube.com/*"
    ],
    "selectors": [
      ".comment-text",
      "#content-text",
      ".media-item-headline",
      ".slim-video-information-title",
      ".yt-spec-button-view-model",
      ".yt-core-attributed-string > span",
      ".yt-core-attributed-string",
      ".shortsLockupViewModelHostMetadataTitle",
      ".YtmCommentRendererText",
      ".ytAttributedStringHost",
      ".title"
    ],
    "additionalExcludeSelectors": [
      ".ytp-caption-window-container",
      "text",
      ".imt-caption-container",
      "ytd-live-chat-frame",
      ".ytm-badge-and-byline-item-byline"
    ],
    "atomicBlockSelectors": [
      ".comment-text"
    ],
    "additionalExtraBlockSelectors": [
      ".caption-visual-line"
    ],
    "additionalMutationExcludeSelectors": [
      ".imt-caption-container *"
    ],
    "injectedCss": [
      ".imt-target img { width: 16px; height: 16px }",
      ".shortsLockupViewModelHostMetadataTitle, h4.compact-media-item-headline {max-height:unset !important;line-clamp:unset !important;overflow:unset !important;-webkit-line-clamp:unset !important;}",
      ".comment-text {max-height:unset;}",
      ".details, .subhead, .video-card-title, .media-item-headline {max-height:unset!important;-webkit-line-clamp:unset!important;}",
      "truncated-text-content {max-height: unset !important;}"
    ],
    "wrapperPrefix": "",
    "wrapperSuffix": "",
    "excludeTagsRemove": [
      "BUTTON"
    ]
  },
  {
    "id": "v1-twitch",
    "matches": [
      "*://www.twitch.tv/*"
    ],
    "additionalExcludeSelectors": [
      ".persistent-player",
      ".chat-line__username-container",
      ".chat-line__no-background span[aria-hidden=true]",
      "[data-a-target=animated-channel-viewers-count],.live-time"
    ]
  },
  {
    "id": "v1-kick",
    "matches": [
      "*://kick.com/*",
      "*://www.kick.com/*"
    ],
    "injectedCss": [
      "html[data-imt-mode=\"dual\"] #predictions-panel > div > .opacity-0, html[data-imt-mode=\"translation\"] #predictions-panel > div > .opacity-0 { display: none !important; }"
    ]
  },
  {
    "id": "v1-youtubeeducation",
    "matches": [
      "https://www.youtubeeducation.com/embed*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-yotube-embed",
    "matches": [
      "https://www.youtube.com/embed*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-youtube",
    "matches": [
      "*://www.youtube.com/*"
    ],
    "excludeMatches": [
      "https://www.youtube.com/t/terms_paidservice"
    ],
    "selectors": [
      "yt-formatted-string[slot=content].ytd-comment-renderer",
      "yt-formatted-string.ytd-video-renderer",
      "yt-formatted-string#content-text",
      "h1",
      "yt-formatted-string#video-title",
      ".ytLockupMetadataViewModelTitle,.shortsLockupViewModelHostOutsideMetadataTitle",
      "yt-formatted-string.span",
      "span#video-title",
      "a#video-title",
      "yt-formatted-string.ytd-transcript-segment-renderer",
      "#description-inline-expander > yt-attributed-string > span",
      "yt-attributed-string > span",
      "yt-formatted-string > span",
      "ytd-notification-renderer .message",
      "#message",
      ".yt_to_text_transcript_text",
      "video-summary-content-view-model",
      ".yt-core-attributed-string",
      "#title",
      ".product-item-title",
      ".product-item-price",
      "#commentCanvas .cmt",
      ".ytwTranscriptSegmentViewModelHost",
      "ytd-shorts ytd-structured-description-content-renderer .ytVideoTitleHeaderViewModelTitle",
      "ytd-shorts ytd-expandable-video-description-body-renderer #plain-snippet-text"
    ],
    "additionalExcludeSelectors": [
      ".ytp-caption-window-container",
      "text",
      ".imt-caption-container",
      "ytd-button-renderer",
      ".ytp-sfn-content div :last-child",
      "yt-button-shape",
      "ytd-comments-header-renderer",
      "yt-content-metadata-view-model",
      "yt-description-preview-view-model button",
      ".yt-page-header-view-model__page-header-title"
    ],
    "additionalExtraBlockSelectors": [
      "yt-formatted-string.ytd-transcript-segment-renderer",
      ".caption-visual-line"
    ],
    "additionalMutationExcludeSelectors": [
      ".imt-caption-container *"
    ],
    "likePreSelectors": [
      "#description-inline-expander .yt-core-attributed-string span",
      "#content-text span"
    ],
    "injectedCss": [
      ".imt-target img { width: 16px; height: 16px }",
      ".metadata-snippet-container {max-height: unset !important;}",
      ".imt-target {text-align: left;}",
      ".imt-target[dir=rtl] {text-align: right;}",
      "#commentCanvas .cmt {display:flex;flex-direction: column;}",
      "#commentCanvas .cmt font br {display: none;}",
      "#video-title, h1.ytd-watch-metadata, .ytd-video-renderer, .yt-lockup-metadata-view-model-wiz__title {-webkit-line-clamp: unset !important;max-height: unset !important;}",
      "yt-formatted-string#video-title, .ShortsLockupViewModelHostOutsideMetadataTitle {-webkit-line-clamp: unset !important;max-height: unset !important;}",
      "ytd-expander.ytd-comment-renderer {--ytd-expander-max-lines: 1000;}",
      ".page-header-view-model-wiz__page-header-title--page-header-title-large {-webkit-line-clamp: unset !important;max-height: unset !important;}",
      "#title, #video-title, .yt-lockup-metadata-view-model__title, .ytLockupMetadataViewModelTitle, .shortsLockupViewModelHostOutsideMetadataTitle, h1.ytd-watch-metadata, .ytwFeedAdMetadataViewModelHostTextsStyleStandardHeadline {-webkit-line-clamp: unset !important;max-height: unset !important;}"
    ],
    "isTranslateTitle": false,
    "blockMinTextCount": 0,
    "lineBreakMaxTextCount": 0,
    "mainFrameMinTextCount": 0,
    "wrapperPrefix": "<br/>",
    "wrapperSuffix": "",
    "isTransformPreTagNewLine": true,
    "excludeSelectorsRemove": [
      "ytd-live-chat-frame"
    ],
    "urlChangeDelay": 2000
  },
  {
    "id": "v1-youtubekids",
    "matches": [
      "*://www.youtubekids.com/*"
    ],
    "additionalInjectedCss": [
      "#video-title { -webkit-line-clamp: unset;max-height: unset; }",
      "h1.ytd-watch-metadata { -webkit-line-clamp: unset;max-height: unset; }",
      "yt-formatted-string#video-title { -webkit-line-clamp: unset;max-height: unset; }",
      "ytd-expander.ytd-comment-renderer { --ytd-expander-max-lines: 1000; }",
      ".details.ytk-compact-video-renderer { height: unset; }",
      ".primary-text.ytk-compact-video-renderer { -webkit-line-clamp: unset;max-height: unset; }"
    ],
    "isTranslateTitle": false,
    "blockMinTextCount": 0,
    "lineBreakMaxTextCount": 0,
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-tvyoutube",
    "matches": [
      "*://tv.youtube.com/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-youtube-subtitle",
    "matches": [
      "*://www.youtube-nocookie.com/*",
      "*://music.youtube.com/*"
    ],
    "additionalExcludeSelectors": [
      ".captions-text",
      ".ytp-caption-segment"
    ],
    "additionalExtraBlockSelectors": [
      ".caption-visual-line"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-instagrammessage",
    "matches": [
      "https://www.instagram.com/direct/*"
    ],
    "selectors": [
      "div[dir=auto].html-div"
    ],
    "wrapperPrefix": "<br/>"
  },
  {
    "id": "v1-instagrampost",
    "matches": [
      "https://www.instagram.com/p/*",
      "https://www.instagram.com/reels/*"
    ],
    "selectors": [
      "h1",
      "ul li h3+div span[dir=auto]",
      "hr+div span[dir=auto][style]",
      "div > div[dir=auto]",
      "div:not([class]) > div > div:nth-child(2)"
    ],
    "excludeSelectors": [
      "hr+div span[dir=auto][style] > span"
    ],
    "additionalInjectedCss": [
      "article ._aagw {position:unset !important;}"
    ],
    "paragraphMinTextCount": 2,
    "blockMinTextCount": 1,
    "wrapperPrefix": "<br/>",
    "excludeSelectorsRemove": [
      "h1 br"
    ]
  },
  {
    "id": "v1-otherinstagram",
    "matches": [
      "https://www.instagram.com/*"
    ],
    "excludeMatches": [
      "https://www.instagram.com/b/*"
    ],
    "selectors": [
      "h1",
      "article span[dir=auto] > span[dir=auto]",
      "._ab1y",
      "ul li h3+div span[dir=auto]",
      "hr+div span[dir=auto][style]",
      "span[dir=auto] > div > span",
      "div > h1[dir=auto]",
      ".x1fkh5qu.x1ddbhtg.x1dlrdel",
      "a[href*='explore/locations/']"
    ],
    "additionalInjectedCss": [
      "article ._aagw {position:unset !important;}"
    ],
    "paragraphMinTextCount": 2,
    "wrapperSuffix": ""
  },
  {
    "id": "v1-1paragraph",
    "matches": [
      "*://1paragraph.app/*"
    ],
    "selectors": [
      "#book"
    ]
  },
  {
    "id": "v1-poeditor",
    "matches": [
      "https://poeditor.com/projects/*"
    ],
    "selectors": [
      ".comment-body",
      ".reference_language .source-string"
    ]
  },
  {
    "id": "v1-substack",
    "matches": [
      "*://*.substack.com/*",
      "*://newsletter.rootsofprogress.org/*",
      "*://www.lennysnewsletter.com/*"
    ],
    "selectorMatches": [
      "link[href^='https://substackcdn.com/bundle/'][rel=preload]"
    ],
    "excludeSelectors": [
      ".publication-footer",
      ".subscribe-footer",
      ".main-menu",
      ".navbar-title-link",
      "[data-testid='navbar']",
      ".navbar-title",
      ".captioned-button-wrap",
      ".subscription-widget-wrap",
      ".tweet-header",
      ".tweet-link-bottom",
      ".expanded-link",
      ".meta-subheader",
      ".comment-meta",
      ".comment-actions"
    ],
    "additionalExtraBlockSelectors": [
      ".reader2-post-title",
      ".tweet-link-top",
      ".tweet-link-bottom",
      ".expanded-link"
    ],
    "injectedCss": [
      "@media (min-width: 600px) { html[data-imt-mode=\"dual\"] [class^='feed-'] [class^='mosaic-'] > a[data-kind='note'][data-size='compact'] > [class^='body-']:has(> [class^='quote-'][data-kind='post']) > [class^='noteText-']:has(> .imt-target) { flex: 1 1 0px !important; -webkit-line-clamp: unset !important; clip-path: none !important; } }",
      "@media (min-width: 600px) { html[data-imt-mode=\"dual\"] [class^='feed-'] [class^='mosaic-'] > a[data-kind='note'][data-size='compact'] > [class^='body-']:has(> [class^='noteText-'] > .imt-target) > [class^='quote-'][data-kind='post'] { flex: 0 1 auto !important; max-block-size: 70px; min-block-size: 0; padding-block: 6px; box-sizing: border-box; overflow: hidden; } }",
      "@media (min-width: 600px) { html[data-imt-mode=\"dual\"] [class^='feed-'] [class^='mosaic-'] > a[data-kind='note'][data-size='compact'] > [class^='body-']:has(> [class^='noteText-'] > .imt-target) > [class^='quote-'][data-kind='post'] > [class^='quoteBody-'] > [class^='quoteText-'] { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1 !important; overflow: hidden; } }"
    ],
    "additionalInjectedCss": [
      ".reader2-clamp-lines { max-height: unset; -webkit-line-clamp: unset; }",
      "[class*='clamp-'] { max-height: unset; -webkit-line-clamp:unset; }",
      ".blurb-text { max-height: unset; }",
      ".comment-body { max-height: unset; }",
      "[class*='_hideSelectio'] { overflow: scroll; }"
    ]
  },
  {
    "id": "v1-seekingalpha",
    "matches": [
      "*://seekingalpha.com/article/*",
      "*://seekingalpha.com/news/*"
    ],
    "selectors": [
      "[data-test-id=card-container]",
      "[data-test-id=comments-section]"
    ],
    "excludeSelectors": [
      "[data-test-id=post-page-meta]",
      "header > div:first-child"
    ]
  },
  {
    "id": "v1-hnalgolia",
    "matches": [
      "*://hn.algolia.com/*"
    ],
    "selectors": [
      ".Story_title > a:first-child",
      ".Story_comment > span"
    ]
  },
  {
    "id": "v1-readwise",
    "matches": [
      "*://read.readwise.io/*"
    ],
    "selectors": [
      "div[class^='_titleRow_']",
      "#document-text-content"
    ]
  },
  {
    "id": "v1-inoreader",
    "matches": [
      "*://www.inoreader.com/*",
      "*://*.inoreader.com/*"
    ],
    "excludeMatches": [
      "https://www.inoreader.com/features*",
      "https://www.inoreader.com/blog*",
      "https://www.inoreader.com/discover*",
      "https://www.inoreader.com/contact*",
      "https://www.inoreader.com/pricing*",
      "https://www.inoreader.com/enterprise*"
    ],
    "selectors": [
      ".article_header_title",
      ".article_title_link",
      ".article_content",
      ".article_magazine_title_link",
      ".blog-post-page",
      "#welcome_center",
      ".gad_overview_articles_wrapper",
      ".library_article_text h4",
      ".header_name",
      ".blog-content"
    ],
    "additionalInjectedCss": [
      ".article_title_link, .library_article_text h4, .gadget_overview_article_title, .article_magazine_title_link, .reader_pane_view_style_2 .column_view_title {-webkit-line-clamp: unset!important;max-height: unset!important;}",
      ".article_tile_content_wraper, div.article_tile {overflow:auto}",
      ".article_header_title {white-space:normal;max-height: unset!important;}",
      ".article_header_title span {display:flex !important;flex-direction: column;}",
      ".ar.article_no_thumbnail, [data-type=article] {height:unset!important;}",
      ".view_style_2 #reader_pane .ar .article_header_text .column_view_info {position:relative!important;}"
    ]
  },
  {
    "id": "v1-aha",
    "matches": [
      "*://*.ideas.aha.io/*"
    ],
    "excludeSelectors": [
      ".comment-header",
      ".vote-status",
      ".idea-meta",
      ".filters-title",
      ".ideas-showing-count",
      ".my-ideas-filters-wrapper",
      ".statuses-filters-wrapper",
      ".categories-filters-wrapper",
      "[class^='attachment']",
      "span[class^='attachment-name']"
    ]
  },
  {
    "id": "v1-googlescholar",
    "matches": [
      "*://scholar.google.*/*",
      "*://scholar.google.com.*/*",
      "*://scholar.google.co.*/*"
    ],
    "selectors": [
      "h3 a[data-clk]",
      "div.gs_rs",
      "td a.gsc_a_at",
      "td div.gs_gray:last-of-type",
      "div.gsc_oci_value",
      "#gs_opinion",
      ".gs_rt",
      ".gsh_csp",
      ".gs_fma_wpr",
      "#gs_as_hp_main"
    ],
    "atomicBlockSelectors": [
      "h3 a[data-clk]"
    ],
    "extraInlineSelectors": [
      "br"
    ],
    "wrapperPrefix": "\n"
  },
  {
    "id": "v1-googlemail",
    "matches": [
      "*://mail.google.com/*"
    ],
    "excludeSelectors": [
      "tr.zA td.xW",
      "tr.zA td.yX",
      "tr.zA .yi",
      "tr.zA .aKS",
      "[role='tab'] .aDG",
      "[role='tab'] .aKs"
    ],
    "extraInlineSelectors": [
      "tr.zA .y6"
    ],
    "translationOnlySelectors": [
      "[role='tab'] .aKz"
    ],
    "additionalInjectedCss": [
      "[role='listitem'] > div { height:auto!important;white-space:unset!important; }",
      "tr.zA .xT { --imt-stacked-dual:1; }",
      "tr.zA:has(.xT > [data-imt='target']) { height:auto!important;padding-top:6px!important;padding-bottom:6px!important; }",
      "tr.zA .a4X:has(.xT > [data-imt='target']), tr.zA .xS:has(.xT > [data-imt='target']) { height:auto!important;max-height:none!important; }",
      "tr.zA .xT:has(> [data-imt='target']) { display:block!important;overflow:hidden!important;text-overflow:ellipsis!important;white-space:nowrap!important;line-height:1.45!important; }",
      "tr.zA .xT:has(> [data-imt='target']) > .yi { display:inline-flex!important;vertical-align:middle!important;margin-inline-end:6px!important; }",
      "tr.zA .xT:has(> [data-imt='target']) .y6:not(.imt-source-hidden), tr.zA .xT:has(> [data-imt='target']) .bog:not(.imt-source-hidden), tr.zA .xT:has(> [data-imt='target']) .y2:not(.imt-source-hidden) { display:inline!important;white-space:nowrap!important;overflow:visible!important; }",
      "tr.zA .xT > [data-imt='target'] { display:block!important;margin-inline-start:0!important;margin-top:2px!important;margin-bottom:0!important;padding-bottom:2px!important;overflow:hidden!important;text-overflow:ellipsis!important;white-space:nowrap!important; }",
      "tr.zA .xT:has(> .imt-source-hidden) { display:flex!important;align-items:center!important; }",
      "tr.zA .xT:has(> .imt-source-hidden) > [data-imt='target'] { flex:1 1 auto!important;min-width:0!important;margin-top:0!important; }",
      "tr.zA .xT > [data-imt='br'], tr.zA .xT > [data-imt='space'] { display:none!important; }"
    ]
  },
  {
    "id": "v1-googlenews",
    "matches": [
      "*://news.google.com/*"
    ],
    "excludeSelectors": [
      ".EyERq",
      ".AOl7G.eejsDc",
      "[aria-label='Home']",
      "[aria-label='For you']",
      "[aria-label='Following']",
      "[aria-label='World']",
      "[aria-label='Local']",
      ".gb_Fc",
      ".wBQf7b",
      ".yPI8Rb",
      ".jKHa4e",
      ".u43Gd",
      ".Zgjpyb",
      "[role='button']",
      "[jsname='rymPhb']",
      ".cbz1ld",
      ".VfPpkd-P5QLlc",
      ".XvhY1d",
      "time",
      ".bInasb"
    ],
    "additionalInjectedCss": [
      ".oovtQ, .MCAGUe, .To2ZZb.DbQnIe {height: unset;}",
      "h4, .IBr9hb, .gPFEn {-webkit-line-clamp: unset!important;}",
      ".cp7Yvc > h2 {display: block;}"
    ],
    "blockMinTextCount": 26
  },
  {
    "id": "v1-outlook",
    "matches": [
      "*://outlook.live.com/*"
    ],
    "excludeSelectors": [
      ".jHAG3.XG5Jd",
      ".OZZZK",
      ".lDdSm",
      ".ZfoST.VlT6S.azUpZ",
      ".GssDD,.xpAva,.oHwUF,.D1eg_",
      "[id=CenterRegion]",
      "[id=RibbonRoot]",
      "[role=toolbar]",
      ".qQbyL,.bkYAr,.gpJ9q,.threeColumnCirclePersonaDivWidth",
      "[class='_rWRU Ejrkd qq2gS D8iyG']"
    ]
  },
  {
    "id": "v1-producthunt",
    "matches": [
      "*://www.producthunt.com/*"
    ],
    "excludeMatches": [
      "https://www.producthunt.com/stories/*"
    ],
    "additionalExcludeSelectors": [
      ".styles_extraInfo__Xs_5Y",
      "[data-test=\"show-more-shoutouts-button\"]",
      ".styles_buttons__kKy_S",
      ".styles_count___6_8F"
    ],
    "additionalInjectedCss": [
      "h5 + p { height:unset; }",
      ".noOfLines-1, .noOfLines-2, .noOfLines-3, .styles_noOfLines-2__k_Ta_, [data-test=\"post-name-481116\"] { -webkit-line-clamp:unset; }"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-codeforces",
    "matches": [
      "https://codeforces.com/*"
    ],
    "additionalStayOriginalSelectors": [
      "[class^='MathJax']"
    ]
  },
  {
    "id": "v1-discord",
    "matches": [
      "https://discord.com/channels/*"
    ],
    "selectors": [
      "li[id^=chat-messages] div[id^=message-content]",
      "div[class^=headerText]",
      "section[aria-label='Search Results'] div[id^=message-content]",
      "div[class^=messagesPopout]",
      "[class^='embedTitle']",
      "[class^='embedDescription']",
      "[class^='promptContent']",
      "li[class^='container'] > div[class^='header']"
    ],
    "additionalExcludeSelectors": [
      "[class*='username']",
      "[class*='repliedMessage']"
    ],
    "additionalExtraBlockSelectors": [
      "[class^='embedFieldValue']",
      "li[class^='card'] div[class^='message']",
      "[data-list-item-id^='forum-channel-list'] div[class^='headerText']"
    ],
    "additionalInjectedCss": [
      "main div[class^=headerText], main div[class^=message], main div[class^=text] {max-height: unset;}",
      "h3[data-text-variant='heading-lg/semibold'] {-webkit-line-clamp: unset;line-height: unset;}",
      "[class*='guildDetails'] > [class*='description'] {-webkit-line-clamp: unset;}"
    ],
    "isTranslateTitle": false,
    "paragraphMinTextCount": 4,
    "wrapperPrefix": "<br />",
    "wrapperSuffix": "",
    "enableRichTranslate": false
  },
  {
    "id": "v1-telegram",
    "matches": [
      "*://web.telegram.org/z/*",
      "*://web.telegram.org/a/*",
      "*://web.telegram.org/k/*",
      "*://web.telegram.org/k/"
    ],
    "selectors": [
      ".text-content",
      ".message",
      ".reply-markup-button-text",
      ".bot-commands-list-element-description",
      "[class*='tabs-tab page-password active']",
      "#auth-qr-form",
      ".document-message"
    ],
    "excludeSelectors": [
      ".time",
      ".peer-title",
      ".document.ext-rar,.bubble-name-forwarded",
      ".message.spoilers-container custom-emoji-element"
    ],
    "additionalExtraBlockSelectors": [
      ".message.spoilers-container em",
      ".message.spoilers-container strong"
    ],
    "isTranslateTitle": false,
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-githubgist",
    "matches": [
      "*://gist.github.com/*"
    ],
    "selectors": [
      ".markdown-body",
      ".readme"
    ]
  },
  {
    "id": "v1-lobste",
    "matches": [
      "*://lobste.rs/*"
    ],
    "excludeMatches": [
      "https://lobste.rs/about",
      "https://lobste.rs/chat"
    ],
    "selectors": [
      ".u-repost-of",
      ".comment_text",
      ".story_text"
    ]
  },
  {
    "id": "v1-slack",
    "matches": [
      "*://*.slack.com/*"
    ],
    "selectors": [
      ".p-rich_text_block",
      ".p-message_pane__foreword",
      ".c-alert__message",
      "[data-qa=message_attachment_text]"
    ],
    "additionalStayOriginalSelectors": [
      "[data-qa=emoji]"
    ]
  },
  {
    "id": "v1-artstationartwork",
    "matches": [
      "*://www.artstation.com/artwork/*"
    ],
    "selectors": [
      ".project-description",
      "div.project-comment-text",
      ".asset-caption"
    ],
    "excludeSelectors": [
      ".project-description a"
    ]
  },
  {
    "id": "v1-sydeny",
    "matches": [
      "*://sydney.instructuremedia.com/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-artstationlearning",
    "matches": [
      "*://www.artstation.com/learning/courses/*"
    ],
    "selectors": [
      "footer.learning-course-description.ng-star-inserted > span"
    ],
    "excludeSelectors": [
      ".learning-card-meta",
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-artstationblog",
    "matches": [
      "https://www.artstation.com/blogs",
      "https://www.artstation.com/blogs/*"
    ],
    "selectors": [
      ".comment-item-body"
    ],
    "excludeSelectors": [
      "blog-card-thumbnail",
      "blog-card-header",
      ".blog-card-author",
      ".blog-card-meta",
      ".blog-view-header",
      ".blog-grid-title",
      ".post-meta-header"
    ],
    "atomicBlockSelectors": [
      ".author-headline",
      ".author-location"
    ]
  },
  {
    "id": "v1-figmacommunity",
    "matches": [
      "*://www.figma.com/community/*"
    ],
    "selectors": [
      "div[class*='mini_cardBottomRow_Metadata']"
    ],
    "excludeSelectors": [
      "div[class*='metadataRight']",
      "div[class*='commentMetaAndOptions']"
    ],
    "stayOriginalSelectors": [
      "[data-tooltip='tooltip-user-info']"
    ],
    "additionalInjectedCss": [
      "div[class*='mini_cardBottomRowSizing'] { height: 3em; }"
    ]
  },
  {
    "id": "v1-googleindex",
    "matches": [
      "https://www.google.com/",
      "https://www.google.com.hk/"
    ],
    "excludeSelectors": [
      "#gb",
      "#SIvCob"
    ]
  },
  {
    "id": "v1-googlesearch",
    "matches": [
      "*://www.google.*/search*"
    ],
    "excludeSelectors": [
      "a h3 + div",
      "div#sfooter",
      ".b5ZQcf",
      ".CEMjEf",
      ".MgUUmf.NUnG9d",
      "#result-stats",
      "[role=navigation]",
      "div.sCuL3",
      "div.eFM0qc.BCF2pd",
      "div.WZ8Tjf",
      "div.adDDi",
      "#headerSection",
      "#rateChatDiv",
      ".title-D5Lgyj",
      "[data-attrid='VisualDigestVideoResult']",
      ".search-enhance-WDIEkP h4",
      ".SPZz6b h2",
      ".CtCigf",
      ".VLkRKc",
      ".EbH0bb",
      ".Wr0c6d",
      ".jleFbf",
      "#searchform",
      ".yg51vc",
      ".CbAZb",
      ".B6fmyf.byrV5b.Mg1HEd",
      "[class='SPa6uf Hqu6dd OSrXXb']",
      "[class='ZtihLe YrbPuc']",
      "[class='kb0PBd A9Y9g'] .TXwUJf,[class='kb0PBd cvP2Ce'] .TXwUJf",
      "[class='wep10b vDF3Oc jIrdcd'],[class='gqF9jc YrbPuc']",
      "span[data-ts]"
    ],
    "additionalExcludeSelectors": [
      "[jscontroller='UsftYd']"
    ],
    "additionalExtraBlockSelectors": [
      ".MUFPAc",
      "[role=heading]"
    ],
    "additionalInjectedCss": [
      ".V82bz, .uAKcGb, .F0FGWb, .Hdw6tb, .M1Sizc, .XVPTd, .Yt787.JGD2rd, .ITZIwc {-webkit-line-clamp: unset!important;max-height: unset!important;}",
      ".pe7FNb {-webkit-line-clamp: unset!important;}",
      ".promotion-3PDMAb {display: none!important;}",
      "div[data-content-feature='1'] > div {-webkit-line-clamp: unset!important;max-height: unset!important;}",
      "div[style='-webkit-line-clamp:*'] {-webkit-line-clamp: unset!important;max-height: unset!important;}",
      "div[role='heading'][id^='news_title_tsuid_'][data-imt-id] {-webkit-line-clamp: unset!important;height: auto!important;overflow: visible!important;}",
      ".Pw4Ldf.RsCEN {height:unset!important;}",
      ".related-question-pair {overflow:auto!important;}"
    ],
    "isTranslateTitle": false,
    "blockMinTextCount": 32,
    "wrapperSuffix": ""
  },
  {
    "id": "v1-lowendtalk",
    "matches": [
      "*://lowendtalk.com/*"
    ],
    "selectors": [
      "[role=heading]",
      "h1",
      ".userContent",
      ".DismissMessage",
      ".PanelColumn",
      ".Meta-Discussion"
    ],
    "excludeSelectors": [
      ".ClearFix .Count"
    ]
  },
  {
    "id": "v1-linkedinfeed",
    "matches": [
      "https://linkedin.com/feed/*"
    ],
    "selectors": [
      "h1",
      ".feed-shared-update-v2__description-wrapper"
    ]
  },
  {
    "id": "v1-indiehackers",
    "matches": [
      "*://www.indiehackers.com/*"
    ],
    "additionalExcludeSelectors": [
      ".portal-entry__date",
      ".portal-entry__byline",
      ".firestore-post__header-metadata",
      ".story__counts",
      ".story__time-ago",
      ".story__byline",
      ".partnerships__age",
      ".job__pay",
      ".author-bio__name-link",
      ".comment__footer"
    ],
    "additionalInjectedCss": [
      ".meetups__meetup-name, .partnerships__title { -webkit-line-clamp: unset!important;max-height: unset!important; }"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-deepwiki",
    "matches": [
      "*://deepwiki.com/*"
    ],
    "additionalExcludeSelectors": [
      "[class*='flex items-center break-all rounded-l px-2 py-1.5 bg-[#e5e5e5] text-[#333333] dark:bg-[#252525] dark:text-[#e4e4e4] rounded-r']",
      "[class*='mb-1 mr-1 inline-flex items-stretch font-mono text-xs !no-underline transition-opacity hover:opacity-75']"
    ]
  },
  {
    "id": "v1-libreddit",
    "matches": [
      "*://libreddit.de/*"
    ],
    "selectors": [
      "h2.post_title",
      ".comment_body > .md"
    ]
  },
  {
    "id": "v1-notionsite",
    "matches": [
      "*://notion.site/*",
      "*://*.notion.site/*"
    ],
    "selectorMatches": [
      ".notion-html body",
      ".notion-app"
    ],
    "excludeSelectors": [
      ".notion-code-block"
    ],
    "likePreSelectors": [
      "#main"
    ],
    "injectedCss": [
      "[aria-label='Templates'] font br {display:none;}"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-newyorker",
    "matches": [
      "*://www.newyorker.com/*"
    ],
    "selectors": [
      "h1",
      "[data-testid=SummaryItemHed]"
    ],
    "excludeSelectors": [
      "[data-testid=PersistentTop]",
      "[data-testid=StackedNavigationHeader]"
    ],
    "urlChangeDelay": 2000
  },
  {
    "id": "v1-typora",
    "matches": [
      "*://typora.io/*"
    ],
    "excludeSelectors": [
      ".tab-slider--nav"
    ]
  },
  {
    "id": "v1-startme",
    "matches": [
      "*://start.me/*"
    ],
    "selectors": [
      ".rss-article__title",
      ".rss-articles-list__article-link",
      ".rss-showcase__title",
      ".rss-showcase__text"
    ]
  },
  {
    "id": "v1-scmp",
    "matches": [
      "*://www.scmp.com/*"
    ],
    "selectors": [
      ".info__subHeadline",
      ".section-content h2"
    ],
    "additionalInjectedCss": [
      ".topic__article-list { height: unset; }",
      ".adverisers__adveriser { height: unset; }",
      ".advertiser__content { height: unset; }",
      ".content-title__link { display:unset;overflow:unset;-webkit-line-clamp:unset; }",
      ".title__text { max-height:unset; -webkit-line-clamp:unset; }",
      ".news-list-item__news-title { max-height:unset; -webkit-line-clamp:unset; }",
      "a[class*='link'] > .link__headline { max-height:unset; -webkit-line-clamp:unset; }"
    ]
  },
  {
    "id": "v1-lesswrong",
    "matches": [
      "*://www.lesswrong.com/*"
    ],
    "additionalExcludeSelectors": [
      ".PostsPagePostHeader-authorAndSecondaryInfo",
      ".Answer-answerHeader",
      "time",
      ".CommentsItemMeta-root",
      ".CommentsListMeta-root",
      ".CommentsTableOfContents-tocPostedAt",
      ".CommentsTableOfContents-commentAuthor",
      ".CommentBottom-bottom"
    ],
    "additionalExtraBlockSelectors": [
      "span.commentOnSelection"
    ]
  },
  {
    "id": "v1-mastodon",
    "matches": [
      "*://mastodon.social/*",
      "*://mastodon.online/*",
      "*://kolektiva.social/*",
      "*://indieweb.social/*",
      "*://mastodon.world/*",
      "*://infosec.exchange/*"
    ],
    "excludeMatches": [
      "*://www.r-project.org/*"
    ],
    "selectorMatches": [
      "div#mastodon"
    ],
    "selectors": [
      "div.status__content__text",
      "div._comp_status_content__text",
      ".about__section__body",
      ".content",
      ".form-container",
      ".account__header__extra"
    ],
    "isTranslateTitle": false,
    "globalAttributes": {
      "[class='notranslate app-holder']": {
        "class": "app-holder"
      }
    }
  },
  {
    "id": "v1-cnbc",
    "matches": [
      "*://www.cnbc.com/*"
    ],
    "additionalExcludeSelectors": [
      "#GlobalNavigation",
      "#GlobalFooter",
      ".LiveBlogHeader-timestampAndShareBarContainer",
      ".LiveBlogHeader-liveUpdatesPill",
      ".QuoteInBody-inlineButton"
    ],
    "additionalInjectedCss": [
      ".Card-titleContainer > div:has(.imt-target) {-webkit-line-clamp: unset!important;max-height: unset!important;}",
      "[style*='-webkit-line-clamp'] { -webkit-line-clamp: unset!important;max-height: unset!important; }"
    ],
    "urlChangeDelay": 1000
  },
  {
    "id": "v1-dailydev",
    "matches": [
      "*://app.daily.dev/*"
    ],
    "selectors": [
      "h1",
      ".typo-body",
      "article h3",
      "[class^=markdown_markdown]"
    ],
    "additionalInjectedCss": [
      ".line-clamp-3 { -webkit-line-clamp: unset }"
    ]
  },
  {
    "id": "v1-pornhub",
    "matches": [
      "*://*.pornhub.com/*",
      "*://pornhub.com/*"
    ],
    "excludeMatches": [
      "*://*.pornhub.com/insights/*",
      "*://pornhub.com/insights/*"
    ],
    "additionalExtraBlockSelectors": [
      ".trendingNow",
      ".searchItem",
      ".tagcloud > a"
    ],
    "additionalInjectedCss": [
      "span.title { height:unset; max-height:unset; }",
      ".detailedInfo { max-height:unset; }",
      ".pcVideoListItem { max-height:unset; }",
      ".wrap { height:unset; }",
      ".entry-header { height:unset; }",
      ".entry-title > a { height:unset;-webkit-line-clamp:unset; }"
    ],
    "wrapperPrefix": "<br/>",
    "wrapperSuffix": "\n"
  },
  {
    "id": "v1-missav",
    "matches": [
      "https://missav.*/*"
    ],
    "additionalExcludeSelectors": [
      ".leading-normal",
      "[class='absolute bottom-1 right-1 rounded-lg px-2 py-1 text-xs text-nord5 bg-gray-800 bg-opacity-75']",
      "[class='absolute bottom-1 left-1 rounded-lg px-2 py-1 text-xs text-nord5 bg-blue-800 bg-opacity-75']"
    ],
    "additionalInjectedCss": [
      ".truncate { white-space:unset; }",
      ".overflow-y-hidden { max-height:unset;overflow-y:unset; }"
    ]
  },
  {
    "id": "v1-javbus",
    "matches": [
      "https://www.javbus.com/*"
    ],
    "excludeSelectors": [
      ".item-tag",
      "date"
    ],
    "additionalInjectedCss": [
      ".photo-info { height:unset; }"
    ]
  },
  {
    "id": "v1-spankbang",
    "matches": [
      "https://spankbang.com/*"
    ],
    "excludeSelectors": [
      ".stats",
      ".thumb"
    ],
    "additionalExtraBlockSelectors": [
      ".searches > a",
      ".tag > a",
      ".extra > a",
      ".positions > li"
    ],
    "additionalInjectedCss": [
      ".video-item > a { white-space:unset; }"
    ]
  },
  {
    "id": "v1-javdb",
    "matches": [
      "https://javdb*.com/*"
    ],
    "excludeSelectors": [
      ".video-number",
      ".score",
      ".has-addons"
    ],
    "additionalInjectedCss": [
      ".video-title { white-space:unset; }"
    ]
  },
  {
    "id": "v1-jable",
    "matches": [
      "https://jable.tv/*"
    ],
    "additionalInjectedCss": [
      ".title { white-space:unset;max-height:unset; }",
      ".img-box > a { position:relative; }"
    ]
  },
  {
    "id": "v1-netflav.player",
    "matches": [
      "https://netflavns1.com/*",
      "https://embedrise.com/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-netflav",
    "matches": [
      "https://netflav*.com/*"
    ],
    "additionalExtraBlockSelectors": [
      ".genre_filter_item",
      "button"
    ],
    "additionalInjectedCss": [
      ".grid_title { max-height:unset; }"
    ]
  },
  {
    "id": "v1-czechvideo",
    "matches": [
      "https://czechvideo.co/*"
    ],
    "additionalInjectedCss": [
      ".short-story { height:unset; }",
      ".short-title { height:unset; }"
    ],
    "globalAttributes": {
      "header": {
        "translate": "unset;"
      }
    }
  },
  {
    "id": "v1-weibo",
    "matches": [
      "*://weibo.com/*",
      "*://*.weibo.*/*"
    ],
    "excludeMatches": [
      "*://passport.weibo.com/sso/signin*",
      "*://kefu.weibo.com/*"
    ],
    "selectors": [
      "div[class^='detail_wbtext']",
      ".weibo-text",
      ".m-feed",
      ".wbpro-feed-content",
      ".wbpro-list .text"
    ],
    "additionalStayOriginalSelectors": [
      ".expand"
    ]
  },
  {
    "id": "v1-uxtension",
    "matches": [
      "*://www.uxento.io/*"
    ],
    "selectors": [
      "[class='px-4 pb-4 text-sm leading-relaxed break-words text-white overflow-hidden']",
      "[class='text-xs leading-relaxed break-words text-[#AAAAB9] mb-2 overflow-hidden']",
      "[class='px-4 pb-4 text-sm leading-relaxed break-words text-white']",
      "[class='text-xs leading-relaxed break-words text-[#AAAAB9] mb-2']",
      "[class='flex min-h-screen flex-col overflow-hidden supports-[overflow:clip]:overflow-clip'] section",
      "h2",
      "article",
      "article h2",
      "article p"
    ],
    "excludeSelectors": [
      "article div[class='flex justify-between items-center px-3']",
      "article div[class='flex items-center gap-2 mb-2']",
      "article div[class='flex justify-between items-center pr-4']",
      "article div[class='px-3 pb-3 pt-1 grid grid-cols-2 gap-4']",
      "article div[class='flex flex-wrap gap-1 mt-1']",
      "article div[class='flex items-center gap-3 pr-12']"
    ]
  },
  {
    "id": "v1-j7tracker",
    "matches": [
      "*://j7tracker.io/*"
    ],
    "additionalExcludeSelectors": [
      ".tweet-author",
      ".ai-suggestions-panel",
      ".following-update-content",
      "[class*='-header']",
      "button",
      ".pause-indicator"
    ]
  },
  {
    "id": "v1-medium",
    "matches": [
      "*://medium.com/*",
      "*://*.medium.com/*"
    ],
    "selectorMatches": [
      "meta[property='al:ios:url'][content^='medium://']"
    ],
    "excludeSelectors": [
      "[aria-label='Post Preview Reading Time']",
      ".speechify-ignore",
      "article pre"
    ],
    "additionalExcludeSelectors": [
      "pre > span"
    ],
    "injectedCss": [
      ".u-lineClamp4, .u-lineClamp3, .u-lineClamp2 {-webkit-line-clamp:unset!important;max-height:unset!important;}"
    ],
    "additionalInjectedCss": [
      "h2, h3 { -webkit-line-clamp: unset;max-height:unset; }",
      "article p { -webkit-line-clamp: unset;max-height:unset; }"
    ],
    "excludeTagsRemove": [
      "PRE"
    ],
    "excludeSelectorsRemove": [
      "i.fa",
      "i[class^='fa-']",
      ".navmenu-container",
      ".google-symbols"
    ],
    "urlChangeDelay": 20
  },
  {
    "id": "v1-nitter",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      "meta[property='og:site_name'][content='Nitter']"
    ],
    "selectors": [
      ".tweet-content",
      ".quote-text"
    ]
  },
  {
    "id": "v1-economist",
    "matches": [
      "*://www.economist.com/*"
    ],
    "excludeSelectors": [
      "footer.ds-footer",
      ".vjs-text-track-display"
    ],
    "extraInlineSelectors": [
      "span[data-caps='initial']"
    ],
    "injectedCss": [
      "a::before {position:relative!important;}",
      "[class^=button] span font {white-space:pre-wrap;}"
    ]
  },
  {
    "id": "v1-healthline",
    "matches": [
      "*://www.healthline.com/*"
    ],
    "excludeSelectors": [
      ".icon-hl-trusted-source-after"
    ]
  },
  {
    "id": "v1-ebay",
    "matches": [
      "*://www.ebay.com/*"
    ],
    "excludeSelectors": [
      "headers",
      "[itemprop=offers]",
      ".dne-itemtile-original-price"
    ],
    "additionalInjectedCss": [
      ".iS4T .zgfQ .uHzw .Ep66 {-webkit-line-clamp: unset;max-height: unset;}",
      "[itemprop=name], .merch-item-title {-webkit-line-clamp: unset;max-height: unset;}"
    ],
    "paragraphMinTextCount": 4
  },
  {
    "id": "v1-skinstore",
    "matches": [
      "*://www.skinstore.com/*"
    ],
    "excludeSelectors": [
      ".responsiveFlyoutMenu_levelOneLink"
    ],
    "paragraphMinTextCount": 4
  },
  {
    "id": "v1-primevideo",
    "matches": [
      "*://www.primevideo.com/*",
      "https://*.amazon.co.*/*video*",
      "https://*.amazon.com/*video*",
      "https://*.amazon.*/*video*"
    ],
    "additionalExcludeSelectors": [
      "#dv-web-player"
    ],
    "additionalMutationExcludeSelectors": [
      "#dv-web-player *"
    ]
  },
  {
    "id": "v1-amazon",
    "matches": [
      "*://www.amazon.*/*"
    ],
    "additionalExcludeSelectors": [
      "#navFooter",
      ".s-price-instructions-style",
      "[class*='-star ']",
      "[data-hook='acr-average-stars-rating-text']",
      ".a-color-price,.a-price",
      "[data-testid='price-section']",
      "[data-component='dui-badge']",
      "#glow-ingress-block,#nav-link-accountList,#nav-orders,#nav-cart",
      ".a-profile-content,[data-hook=product-variation-attributes],[data-hook=helpfulVoteWidget],[data-hook=reportAbuseButton],[data-hook=helpful-vote-statement]"
    ],
    "additionalExtraBlockSelectors": [
      ".a-size-small.a-link-normal.page-banner-link.a-nowrap"
    ],
    "additionalInjectedCss": [
      ".a-carousel-viewport {height:unset;}",
      "[class*='clamp'] {max-height: unset!important;-webkit-line-clamp: unset!important;}",
      "[data-rows] {max-height: unset!important;-webkit-line-clamp: unset!important;}",
      "[data-a-expander-name='review_text_read_more'] { max-height: unset;}",
      ".compact.primaryText.primaryTextOnly {max-height: unset;-webkit-line-clamp: unset;}",
      ".format {-webkit-line-clamp: unset;}",
      ".dcl-truncate, [class*='textButton'], span[data-a-max-rows] {max-height:unset!important;-webkit-line-clamp: unset!important;}",
      ".a-reactive-container-transition, .a-cardui-uninitialized {height:unset!important;max-height:unset!important;}"
    ],
    "paragraphMinTextCount": 1
  },
  {
    "id": "v1-visualstudiomarketplace",
    "matches": [
      "*://marketplace.visualstudio.com/*"
    ],
    "additionalExcludeSelectors": [
      ".core-info-second-row",
      ".core-info-third-row",
      ".meta-data-list",
      ".item-title",
      ".breadcrumb",
      ".itemDetails-right",
      ".ux-user-name",
      ".ux-updated-date",
      ".ux-item-second-row-wrapper",
      ".stats-and-offer",
      ".header-container"
    ],
    "atomicBlockSelectors": [
      ".core-info-cell > div.name"
    ],
    "additionalInjectedCss": [
      ".item-details-control-root.ux-item-shortdesc { height: unset; overflow: visible; max-height:unset; }"
    ]
  },
  {
    "id": "v1-bloomberg",
    "matches": [
      "*://www.bloomberg.com/*"
    ],
    "excludeMatches": [
      "https://www.bloomberg.com/live/*"
    ],
    "excludeSelectors": [
      ".ticker-bar",
      "[aria-label=Banner]",
      "aside",
      "[data-component=ticker-bar]",
      "footer.bb-global-footer",
      ".vjs-text-track-display"
    ],
    "mainFrameMinTextCount": 0,
    "excludeSelectorsRemove": [
      "nav"
    ],
    "translationOnlySelectors": [
      "[data-component='carousel'] article span"
    ],
    "urlChangeDelay": 2000
  },
  {
    "id": "v1-baiduxueshu",
    "matches": [
      "*://xueshu.baidu.com/*"
    ],
    "additionalInjectedCss": [
      ".abstract_wr { height: unset; overflow: visible; max-height:unset; }"
    ]
  },
  {
    "id": "v1-sciencedirect",
    "matches": [
      "*://www.sciencedirect.com/*"
    ],
    "excludeMatches": [
      "*://www.sciencedirect.com/*/pdf/download/*"
    ],
    "additionalExcludeSelectors": [
      ".bibliography",
      ".author-group"
    ],
    "stayOriginalSelectors": [
      "span.display figure",
      "span.formula",
      "span.math"
    ],
    "additionalExtraBlockSelectors": [
      "span.display",
      "span.captions",
      "span[id^=cap]"
    ],
    "additionalInjectedCss": [
      "h2 {font-size:unset;}",
      ".u-clamp-2-lines {-webkit-line-clamp:unset!important;}",
      ".imt-target {content-visibility:auto;}"
    ],
    "enableRichTranslate": true,
    "globalAttributes": {
      "#abspara0010 br": {
        "style": "display:none;"
      }
    },
    "urlChangeDelay": 2000
  },
  {
    "id": "v1-thehighestofthemountains",
    "matches": [
      "*://www.thehighestofthemountains.com/*"
    ],
    "additionalExtraBlockSelectors": [
      "div"
    ]
  },
  {
    "id": "v1-extra-block-sites",
    "matches": [
      "*://coinmarketcap.com/*",
      "*://www.whoscored.com/*",
      "*://www.qidian.com/*",
      "*://docs.pytorch.org/*"
    ],
    "additionalExtraBlockSelectors": [
      "div[class='sc-3502f6cd-0 JxHqg']",
      ".stat-info .stat-label",
      ".type-list a",
      ".tutorial-filter"
    ]
  },
  {
    "id": "v1-ieee",
    "matches": [
      "*://spectrum.ieee.org/*"
    ],
    "additionalExtraBlockSelectors": [
      "small"
    ]
  },
  {
    "id": "v1-bank",
    "matches": [
      "*://xfb.nbcb.com.cn/*"
    ],
    "additionalExtraBlockSelectors": [
      ".ibm, .ibt",
      ".cell-box",
      "[role=tab]"
    ]
  },
  {
    "id": "v1-notateslaapp",
    "matches": [
      "*://www.notateslaapp.com/*"
    ],
    "additionalExtraBlockSelectors": [
      ".nav > *"
    ]
  },
  {
    "id": "v1-annasarchive",
    "matches": [
      "*://*.annas-archive.org/*",
      "*://annas-archive.org/*"
    ],
    "additionalExtraBlockSelectors": [
      "a.custom-a"
    ],
    "additionalInjectedCss": [
      "div[id^='link-index-'] { height: unset; max-height: unset; }",
      "main div[class*='h-[125]'] { height:auto }"
    ]
  },
  {
    "id": "v1-explainshell",
    "matches": [
      "*://explainshell.com/*"
    ],
    "selectors": [
      "[class='help-box']"
    ]
  },
  {
    "id": "v1-googleplay",
    "matches": [
      "*://play.google.com/*"
    ],
    "excludeSelectors": [
      ".vlGucd",
      ".ubGTjb",
      ".page-nums"
    ],
    "additionalInjectedCss": [
      ".Epkrse { -webkit-line-clamp:unset; }",
      "div[data-g-id='description'] { -webkit-line-clamp:unset;max-height:unset; }"
    ]
  },
  {
    "id": "v1-tumblr",
    "matches": [
      "*://www.tumblr.com/*"
    ],
    "selectors": [
      "article h1",
      "article > header + div",
      "[data-testid=notes-root] p",
      "div.k31gt",
      "p",
      "article ul",
      "article h2",
      "article h3",
      "article h4",
      "article h5",
      "article h6",
      "article blockquote",
      "article ol"
    ],
    "excludeSelectors": [
      "div.fAAi8",
      "div.wvu3V"
    ]
  },
  {
    "id": "v1-tinytask",
    "matches": [
      "https://www.tinytask.net/*"
    ],
    "additionalInjectedCss": [
      "table > tbody > tr > td > center > table > tbody > tr > td > ul > li { height: 100% }"
    ]
  },
  {
    "id": "v1-foxnews",
    "matches": [
      "*://www.foxnews.com/*"
    ],
    "excludeSelectors": [
      ".site-footer",
      ".components-MessageDetails-index__message-details-wrapper",
      "div[class^=SlideDown__container]",
      ".components-MessageActions-index__messageActionsWrapper",
      "span[data-openweb-allow-amp]",
      "div.spcv_typing-users"
    ],
    "shadowRootSelectors": [
      "[data-spot-im-module-default-area='conversation'] > div"
    ],
    "excludeTags": [
      "TITLE",
      "LINK",
      "SCRIPT",
      "STYLE",
      "TEXTAREA",
      "SVG",
      "G",
      "NOSCRIPT",
      "BASE",
      "PRE",
      "WBR",
      "RT",
      "RP",
      "META",
      "TEXT",
      "IMG",
      "SUB",
      "SUP",
      "CODE",
      "TT",
      "ASIDE"
    ]
  },
  {
    "id": "v1-opennet",
    "matches": [
      "*://opennet.ru/*"
    ],
    "excludeTags": [
      "TITLE",
      "SCRIPT",
      "STYLE",
      "TEXTAREA",
      "SVG",
      "NOSCRIPT",
      "BASE",
      "PRE",
      "WBR",
      "RT",
      "RP",
      "META",
      "LABEL",
      "IMG",
      "SUB",
      "SUP",
      "CODE",
      "TT"
    ],
    "excludeTagsRemove": [
      "LINK",
      "G",
      "MATH",
      "TTS-SENTENCE",
      "AIO-CODE"
    ]
  },
  {
    "id": "v1-construct",
    "matches": [
      "*://www.construct.net/*"
    ],
    "excludeMatches": [
      "*://preview.construct.net/*",
      "*://editor.construct.net/*"
    ],
    "selectors": [
      "aside",
      "div.manualContent"
    ],
    "additionalExcludeSelectors": [
      "div.topNav",
      "div.usernameLink",
      "ul.authorDetails",
      "ul.tagViewer",
      "ul.breadCrumbNav",
      "ul.subForumForums",
      "ul.postTools",
      "li.comment ul.controls",
      "div.forumTopNavWrap",
      "div.downloadWrap",
      "div.articleLeftMenu",
      "div.usernameTextWrap",
      "div.favouriteWrap",
      "div.bannerWrapper",
      "div.viewAddonRightMenu",
      "div.extendedMenu.addonsSubMenu",
      "#BottomLinks.bottomLinks",
      "div#LeftSide.leftSide",
      "div#BottomWrap.bottomWrap",
      "div.courseListWrap div.overview",
      "div.conversationControls",
      "div.contentWrapper h1",
      "td.location a#LocationLink",
      "#TopLevelComments .topBar",
      "#TopLevelComments .controls",
      ".tagViewWrap",
      ".changeCount",
      ".otherStats",
      ".FilterMenu",
      ".mobileTopicStats",
      ".forumControlsWrapper",
      ".forumsBottomNavWrap",
      ".breadCrumbNav",
      ".favouriteWrap",
      ".usernameLink",
      ".followWrapper",
      ".blogPostStats",
      ".manualContent dl dt"
    ],
    "stayOriginalSelectors": [
      "a.usernameReference"
    ],
    "additionalExtraInlineSelectors": [
      "a.forumLink"
    ],
    "additionalInjectedCss": [
      "td.location a#LocationLink { padding-top: 4px; }",
      "div.articleMain .tutCourseWrap { align-items: flex-start; }"
    ]
  },
  {
    "id": "v1-fandom",
    "matches": [
      "*://*.fandom.com/*"
    ],
    "additionalExcludeSelectors": [
      "header.fandom-community-header",
      "div.ph-registration-buttons"
    ],
    "additionalExtraBlockSelectors": [
      ".mp-nav a"
    ],
    "additionalInjectedCss": [
      ".imt-target {display: unset!important;}",
      "#mw-content-text > div > div:nth-child(1) { height:100%; }"
    ],
    "isTransformPreTagNewLine": true,
    "urlChangeDelay": 800
  },
  {
    "id": "v1-huggingface",
    "matches": [
      "*://huggingface.co/*"
    ],
    "additionalExcludeSelectors": [
      "thead",
      "ul.text-base",
      "div.absolute.truncate",
      "nav",
      "ul[class*='dark:border-gray-800']",
      "div[class*='from-gray-100-to-white']"
    ],
    "additionalInjectedCss": [
      ".line-clamp-2, h2 {-webkit-line-clamp:unset;max-height:unset;}"
    ]
  },
  {
    "id": "v1-statista",
    "matches": [
      "*://www.statista.com/*"
    ],
    "additionalInjectedCss": [
      ".itemContent__text { height:unset;max-height:unset; }",
      ".itemContent__subline { height:unset;max-height:unset; }"
    ]
  },
  {
    "id": "v1-epubreader",
    "matches": [
      "*://epub-reader.online/*"
    ],
    "atomicBlockSelectors": [
      "div.slide-contents-item"
    ],
    "additionalInjectedCss": [
      "span.slide-contents-item-label { overflow:visible;max-height:unset;white-space:normal; }"
    ]
  },
  {
    "id": "v1-auth0openai",
    "matches": [
      "*://auth0.openai.com/*"
    ],
    "excludeSelectors": [
      "form",
      "header > h1"
    ]
  },
  {
    "id": "v1-chatopenai",
    "matches": [
      "*://chat.openai.com/*",
      "*://chatgpt.com/*"
    ],
    "excludeSelectors": [
      "div.absolute.bottom-0.left-0.w-full",
      "h1",
      "div#headlessui-portal-root",
      "nav",
      "ul[aria-multiselectable]",
      "pre",
      "div[class='flex flex-col items-start']",
      "div[class='flex items-center justify-center gap-1 border-b border-black/10 bg-gray-50 p-3 text-gray-500 dark:border-gray-900/50 dark:bg-gray-700 dark:text-gray-300']"
    ],
    "additionalInjectedCss": [
      "[class*='line-clamp'] { max-height:unset;-webkit-line-clamp:unset;height:unset;white-space:unset; }"
    ],
    "isTranslateTitle": false,
    "wrapperPrefix": "",
    "enableRichTranslate": true,
    "excludeTagsRemove": [
      "BUTTON"
    ]
  },
  {
    "id": "v1-poe",
    "matches": [
      "https://poe.com/*"
    ],
    "excludeSelectors": [
      ".MarkdownLink_linkifiedLink__KxC9G",
      "menu",
      "aside",
      "pre"
    ],
    "additionalInjectedCss": [
      "[class^='BotListItem_botDescription'] { -webkit-line-clamp: unset; }"
    ]
  },
  {
    "id": "v1-janitorai",
    "matches": [
      "https://janitorai.com/*"
    ],
    "excludeTagsRemove": [
      "PRE",
      "CODE"
    ],
    "stayOriginalTagsRemove": [
      "CODE"
    ]
  },
  {
    "id": "v1-glasp",
    "matches": [
      "*://glasp.co/*"
    ],
    "excludeSelectors": [
      ".home_overview_list_content_wrapper"
    ]
  },
  {
    "id": "v1-nyassembly",
    "matches": [
      "*://nyassembly.gov/*"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-developerchrome",
    "matches": [
      "*://developer.chrome.com/*"
    ],
    "excludeSelectors": [
      "web-tabs",
      "ul.code-sections--summary"
    ]
  },
  {
    "id": "v1-android",
    "matches": [
      "*://developer.android.google.cn/*",
      "*://developer.android.com/*"
    ],
    "selectors": [
      "aside",
      "google-codelab-step"
    ]
  },
  {
    "id": "v1-ft",
    "matches": [
      "*://www.ft.com/*"
    ],
    "excludeSelectors": [
      "footer",
      "[aria-labelledby=cookie-banner-aria-label]"
    ]
  },
  {
    "id": "v1-microsoft",
    "matches": [
      "https://apps.microsoft.com/store/detail/*"
    ],
    "selectors": [
      "pre"
    ],
    "additionalInjectedCss": [
      ".line-clamp { -webkit-line-clamp:unset;max-height:unset; }"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-gitlab",
    "matches": [
      "*://gitlab.com/*"
    ],
    "excludeSelectors": [
      ".tree-content-holder",
      "nav",
      ".home-panel-metadata",
      "div[data-testid=project_topic_list]",
      ".commit"
    ]
  },
  {
    "id": "v1-tiktok",
    "matches": [
      "https://www.tiktok.com/*/video/*",
      "https://www.tiktok.com/*"
    ],
    "additionalExcludeSelectors": [
      "[class*='DivInfoPosition']",
      "[data-e2e*='-count']",
      "[data-e2e='nav-foryou']",
      "[data-e2e*='view-more']",
      "[data-e2e*='comment-reply']",
      "[data-e2e*='comment-username']",
      "[class*='DivCommentSubContentSplitWrapper']",
      "[class*='DivViewRepliesContainer']"
    ],
    "additionalMutationExcludeSelectors": [
      "[class*='DivInfoPosition'] *"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-rfceditor",
    "matches": [
      "*://www.rfc-editor.org/*",
      "*://docs.haproxy.org/*"
    ],
    "excludeTags": [
      "TITLE",
      "SCRIPT",
      "STYLE",
      "TEXTAREA",
      "SVG",
      "NOSCRIPT",
      "BASE",
      "WBR",
      "RT",
      "RP",
      "META",
      "IMG",
      "SUB",
      "SUP",
      "CODE",
      "TT",
      "ASIDE",
      "FOOTER"
    ],
    "isTransformPreTagNewLine": true,
    "excludeTagsRemove": [
      "LINK",
      "G",
      "PRE",
      "TTS-SENTENCE",
      "AIO-CODE"
    ]
  },
  {
    "id": "v1-steamcommunity",
    "matches": [
      "*://steamcommunity.com/*"
    ],
    "excludeSelectors": [
      ".forum_paging",
      ".forum_topic_reply_count",
      ".forum_topic_lastpost",
      ".forum_topic_award_count",
      ".discussion_search_pagingcontrols",
      ".found_helpful,.vote_header,.date_posted,.early_access_review,.apphub_CardContentAuthorBlock"
    ],
    "additionalExtraBlockSelectors": [
      ".apphub_sectionTab"
    ],
    "additionalInjectedCss": [
      ".forum_topic, .rightbox_list_option, .appHubShortcut {height: unset;}",
      ".forum_topic_name {white-space:normal;line-height: 1.25rem; padding: 6px 20px 0 0;}",
      ".forum_topic_op {clear: left; padding: 0 0 6px 2rem;}"
    ]
  },
  {
    "id": "v1-steampoweredapp",
    "matches": [
      "*://store.steampowered.com/app/*"
    ],
    "selectors": [
      ".game_page_autocollapse_ctn iframe"
    ],
    "excludeSelectors": [
      "#global_actions",
      "#store_controls",
      "#foryou_tab",
      "[class*=persona]",
      "a.btn_medium",
      ".persona_name",
      ".hours.ellipsis",
      ".checkcol",
      ".postedDate",
      ".dev_row .summary",
      ".already_in_library",
      ".game_header_image_ctn .grid_content",
      ".ds_flag.ds_wishlist_flag",
      ".early_access_review.tooltip",
      ".communitylink_achievement_images",
      ".user_reviews_summary_row.summary",
      ".review_award_ctn",
      ".add_to_wishlist_area",
      ".next_in_queue_content",
      ".glance_tags.popular_tags",
      ".game_purchase_action",
      ".vote_button_ctn",
      "#VoteUpDownBtnCtn",
      "#footer",
      "#ViewAllReviewssummary",
      ".user_reviews",
      ".ReviewContentCtn .title",
      ".author_counts,.control_block,.vote_info"
    ],
    "atomicBlockSelectors": [
      ".game_area_sys_req_leftCol",
      ".game_area_sys_req_rightCol"
    ],
    "extraInlineSelectors": [
      ".pulldown"
    ],
    "additionalInjectedCss": [
      ".game_description_snippet { max-height:unset; overflow: scroll; }",
      ".game_purchase_area_friends_want { height: auto; padding-bottom: 6px; }",
      ".div.early_access_banner { height: 84px }",
      ".franchise_notice > * { height: 84px }"
    ]
  },
  {
    "id": "v1-nature",
    "matches": [
      "https://www.nature.com/articles/*"
    ],
    "excludeMatches": [
      "https://www.nature.com/articles/*.pdf"
    ],
    "excludeSelectors": [
      ".c-header",
      ".c-recommendations-header",
      ".c-recommendations-list-container",
      ".c-article-references__links",
      ".c-article-identifiers",
      ".c-article-author-list",
      ".c-article-metrics-bar__wrapper",
      ".c-article__pill-button",
      "#author-information-content",
      "#article-info-section",
      ".pdf-content"
    ],
    "additionalInjectedCss": [
      ".imt-target {content-visibility:auto;}"
    ]
  },
  {
    "id": "v1-webofscience",
    "matches": [
      "https://www.webofscience.com/*",
      "https://webofscience.clarivate.*/*",
      "*://www-webofscience-com-*.*/*",
      "*://webofscience-clarivate*.*/*",
      "*://*.ustc.edu.*/*wos*"
    ],
    "selectorMatches": [
      "app-wos.mat-typography"
    ],
    "additionalExcludeSelectors": [
      "app-custom-breadcrumbs",
      ".summary-left-panel",
      ".authors",
      "app-full-record-keywords mark",
      "mat-sidenav",
      "[name=pubdate]",
      "[data-ta^=Summary-]",
      "app-summary-authors",
      ".search-text",
      ".mat-drawer-inner-container",
      "[class*='sidenav-panel']"
    ],
    "additionalExtraBlockSelectors": [
      "app-summary-authors + div",
      "app-full-record-keywords span span",
      "[data-ta=summary-record-title-link]",
      "[cdxanalyticscategory=wos-recordCard_ExpandAbstract]"
    ],
    "additionalInjectedCss": [
      ".abstract { height:auto !important; }",
      ".show-more-lines { height:unset !important; }"
    ],
    "urlChangeDelay": 600
  },
  {
    "id": "v1-science",
    "matches": [
      "*://www.science.org/*"
    ],
    "additionalExcludeSelectors": [
      ".core-self-citation",
      ".contributors"
    ],
    "additionalStayOriginalSelectors": [
      ".open-in-viewer"
    ]
  },
  {
    "id": "v1-appleinsider",
    "matches": [
      "*://appleinsider.com/*"
    ],
    "excludeSelectors": [
      "#topic-nav"
    ]
  },
  {
    "id": "v1-jetbrains",
    "matches": [
      "https://*.jetbrains.com/*"
    ],
    "excludeSelectors": [
      ".toolbar__ee8",
      "[data-test=\"left-sidebar\"]"
    ],
    "additionalExcludeSelectors": [
      ".comment__info",
      ".symbol.monospace"
    ],
    "additionalExtraBlockSelectors": [
      "[data-test=prompt]"
    ],
    "additionalInjectedCss": [
      ".card p, .card h4 { -webkit-line-clamp:unset; }"
    ]
  },
  {
    "id": "v1-theverge",
    "matches": [
      "*://www.theverge.com/*"
    ],
    "additionalExcludeSelectors": [
      ".k8dtcj0",
      "._2xqpwjf._2xqpwj0"
    ],
    "additionalExtraBlockSelectors": [
      "[role='article'] p"
    ],
    "shadowRootSelectors": [
      "div#coral_thread > div"
    ]
  },
  {
    "id": "v1-lookintobitcoin",
    "matches": [
      "https://www.lookintobitcoin.com/charts/*"
    ],
    "excludeSelectors": [
      "svg"
    ]
  },
  {
    "id": "v1-openaidocs",
    "matches": [
      "https://platform.openai.com/docs*"
    ],
    "additionalExcludeSelectors": [
      ".pheader"
    ]
  },
  {
    "id": "v1-pkgstd",
    "matches": [
      "https://pkg.go.dev/std"
    ],
    "selectors": [
      "td.UnitDirectories-desktopSynopsis"
    ]
  },
  {
    "id": "v1-pkg",
    "matches": [
      "https://pkg.go.dev/*"
    ],
    "selectors": [
      "div.UnitDetails",
      "#_nav_group_README",
      "p.SearchSnippet-infoLabel",
      ".go-Container"
    ]
  },
  {
    "id": "v1-explainpaper",
    "matches": [
      "https://www.explainpaper.com/reader*"
    ],
    "selectors": [
      ".leading-relaxed",
      ".chat-messages p",
      ".text-sm"
    ],
    "isTranslateTitle": false
  },
  {
    "id": "v1-wandb",
    "matches": [
      "*://wandb.ai/*"
    ],
    "selectors": [
      ".report-page-top"
    ],
    "additionalStayOriginalSelectors": [
      "span[data-slate-inline=true]"
    ]
  },
  {
    "id": "v1-paulgraham",
    "matches": [
      "*://paulgraham.com/*"
    ],
    "selectors": [
      "font[face=verdana]"
    ],
    "additionalExtraBlockSelectors": [
      "font[face=verdana]"
    ],
    "enableRichTranslate": false
  },
  {
    "id": "v1-zendesk",
    "matches": [
      "https://*.zendesk.com/agent/*"
    ],
    "selectors": [
      "[data-test-id*=subject]",
      "[data-test-id*=content] > span",
      ".zd-comment",
      ".title"
    ]
  },
  {
    "id": "v1-migadu",
    "matches": [
      "*://webmail.migadu.com/*"
    ],
    "selectors": [
      ".bodyText"
    ]
  },
  {
    "id": "v1-thehackernews",
    "matches": [
      "*://thehackernews.com/*"
    ],
    "selectors": [
      ".pop-title"
    ],
    "excludeSelectors": [
      "span#blog-pager-older-link",
      "span.h-datetime"
    ]
  },
  {
    "id": "v1-brown",
    "matches": [
      "*://cs.brown.edu/*"
    ],
    "excludeSelectors": [
      ".SCodeFlow"
    ]
  },
  {
    "id": "v1-tass",
    "matches": [
      "*://tass.ru/*"
    ],
    "additionalInjectedCss": [
      "#__next { font-size: 19px;line-height:28px; }"
    ]
  },
  {
    "id": "v1-fiverr",
    "matches": [
      "https://www.fiverr.com/inbox/*"
    ],
    "selectors": [
      ".message-body",
      "article[data-testid=index-container]"
    ],
    "additionalExcludeSelectors": [
      "[data-testid=basic-message-header]",
      "[data-testid=message-header-timestamp]",
      "time",
      ".user-name",
      ".user-info",
      ".header"
    ]
  },
  {
    "id": "v1-jira",
    "matches": [
      "*://jira.*.com/browse/*",
      "*://jira.*.com/projects/*"
    ],
    "selectors": [
      "[id=descriptionmodule]",
      "[id=summary-val]",
      "div.action-body",
      "td.stsummary"
    ]
  },
  {
    "id": "v1-thehill",
    "matches": [
      "*://thehill.com/*"
    ],
    "excludeSelectors": [
      "div.featured-cards__byline",
      "div.list-item__meta",
      ".tags__item",
      "div.extended-scroll__header",
      ".submitted-by",
      ".site-header--has-alert-banner",
      ".homepage__container__opinion__item__byline",
      ".homepage__container__header",
      ".archive__item__meta"
    ],
    "injectedCss": [
      ".most-popular-item { max-height: unset !important; }",
      ".most-popular-item__link { -webkit-line-clamp: unset !important; }"
    ]
  },
  {
    "id": "v1-ubuntu",
    "matches": [
      "*://manpages.ubuntu.com/*"
    ],
    "selectors": [
      "pre"
    ]
  },
  {
    "id": "v1-spiedigitallibrary",
    "matches": [
      "*://www.spiedigitallibrary.org/*"
    ],
    "excludeTags": [
      "TITLE",
      "SCRIPT",
      "STYLE",
      "TEXTAREA",
      "SVG",
      "G",
      "NOSCRIPT",
      "BASE",
      "PRE",
      "WBR",
      "RT",
      "RP",
      "META",
      "IMG",
      "SUB",
      "SUP",
      "CODE",
      "TT",
      "ASIDE",
      "FOOTER"
    ],
    "excludeTagsRemove": [
      "LINK"
    ]
  },
  {
    "id": "v1-promptingguide",
    "matches": [
      "*://www.promptingguide.ai/*"
    ],
    "selectors": [
      "article",
      "li"
    ]
  },
  {
    "id": "v1-ground",
    "matches": [
      "*://ground.news/*"
    ],
    "additionalInjectedCss": [
      ".line-clamp-3 { -webkit-line-clamp: unset !important; }"
    ]
  },
  {
    "id": "v1-ietf",
    "matches": [
      "*://*.ietf.org/doc/html/*"
    ],
    "additionalExtraBlockSelectors": [
      "[href^='#page']"
    ],
    "isTransformPreTagNewLine": true,
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-newsminimalist",
    "matches": [
      "https://www.newsminimalist.com/"
    ],
    "additionalExtraBlockSelectors": [
      ".inline-flex"
    ],
    "excludeTagsRemove": [
      "BUTTON"
    ]
  },
  {
    "id": "v1-yandexindex",
    "matches": [
      "https://yandex.com/"
    ],
    "selectors": [
      ".tabs__item-text"
    ]
  },
  {
    "id": "v1-yandexsearch",
    "matches": [
      "https://yandex.com/search/*"
    ],
    "excludeSelectors": [
      ".KeyValue-Row",
      ".EntityFeedbackFooter",
      ".Organic-Subtitle",
      ".SerpFooter-Content",
      ".serp-user",
      ".Pager"
    ],
    "additionalInjectedCss": [
      ".ExtendedText-Toggle { white-space:normal; }"
    ]
  },
  {
    "id": "v1-yandex",
    "matches": [
      "https://yandex.com/video/*"
    ],
    "selectors": [
      ".serp-item__title",
      ".serp-item__text",
      ".Keypoints-ItemTitle",
      ".bes-epmjnzm-idtktyj",
      ".OrganicTitle-LinkText",
      "h1.VideoTitle"
    ],
    "additionalInjectedCss": [
      ".serp-item__title { -webkit-line-clamp: unset;max-height:unset; }",
      ".serp-item__text { -webkit-line-clamp: unset;max-height:unset; }",
      ".OrganicTitle-LinkText { -webkit-line-clamp: unset;max-height:unset; }",
      "h1.VideoTitle { -webkit-line-clamp: unset;max-height:unset; }",
      ".link .serp-item__keypoints { bottom:2px; }",
      ".OrganicTitle { max-height:unset; }"
    ]
  },
  {
    "id": "v1-react",
    "matches": [
      "*://react.dev/*"
    ],
    "additionalInjectedCss": [
      "[class*='h-\\[40px\\]'] {height: unset !important;}"
    ]
  },
  {
    "id": "v1-perplexity",
    "matches": [
      "https://www.perplexity.ai/*"
    ],
    "excludeMatches": [
      "https://www.perplexity.ai/hub/*",
      "https://www.perplexity.ai/*/hub/*",
      "https://www.perplexity.ai/onboarding",
      "https://www.perplexity.ai/enterprise*",
      "https://www.perplexity.ai/2024recap"
    ],
    "additionalExcludeSelectors": [
      "[data-framer-name='Desktop']"
    ],
    "additionalStayOriginalSelectors": [
      "a.citation",
      "[class='my-md pb-xs pt-sm']"
    ],
    "additionalInjectedCss": [
      "[class*=line-clamp] { -webkit-line-clamp: unset !important; }"
    ]
  },
  {
    "id": "v1-allmyfaves",
    "matches": [
      "https://allmyfaves.com/"
    ],
    "selectors": [
      "p"
    ],
    "paragraphMinTextCount": 2
  },
  {
    "id": "v1-kadaza",
    "matches": [
      "https://www.kadaza.com/"
    ],
    "selectors": [
      ".header span.title",
      ".custom-content-footer"
    ],
    "paragraphMinTextCount": 2
  },
  {
    "id": "v1-genuine",
    "matches": [
      "*://blog.genuine.com/*"
    ],
    "excludeSelectors": [
      "div.enlighter"
    ]
  },
  {
    "id": "v1-chinadaily",
    "matches": [
      "*://www.chinadaily.com.cn/*"
    ],
    "excludeSelectors": [
      ".topNav",
      ".topNav2_art > span",
      ".topNav_art2 > .dropdown",
      ".dibu-three",
      ".topBar",
      "#div_currpage"
    ],
    "injectedCss": [
      "a { height: unset !important; }",
      "li { height: unset !important; }",
      "div { height: unset !important; }",
      ".imt-target {color:black;}"
    ]
  },
  {
    "id": "v1-braynzarsoft",
    "matches": [
      "*://www.braynzarsoft.net/*"
    ],
    "additionalExcludeSelectors": [
      "#content-header",
      ".sidebar-section",
      ".rating-box",
      ".tutorial-stat",
      "#bookmark-btn",
      ".question-footer",
      ".adsbygoogle",
      ".footer",
      ".type",
      ".views",
      ".questioninputcode"
    ],
    "additionalInjectedCss": [
      ".tutorial-desc {overflow: scroll !important;}",
      ".question-title {display:inline-flex !important;}"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-yuque",
    "matches": [
      "https://www.yuque.com/*"
    ],
    "excludeSelectors": [
      ".lark-virtual-tree"
    ]
  },
  {
    "id": "v1-bearblog",
    "matches": [
      "https://bearblog.dev/discover/*"
    ],
    "excludeTags": [
      "small"
    ]
  },
  {
    "id": "v1-researchgate",
    "matches": [
      "*://www.researchgate.net/*"
    ],
    "excludeSelectors": [
      ".nova-legacy-v-publication-item__meta-data",
      ".nova-legacy-v-publication-item__person-list",
      ".js-authors-list"
    ]
  },
  {
    "id": "v1-theatlantic",
    "matches": [
      "*://www.theatlantic.com/*",
      "https://mashable.com/*"
    ],
    "additionalExcludeSelectors": [
      "footer:last-of-type",
      "nav",
      "header div.subtitle-2.w-full"
    ]
  },
  {
    "id": "v1-dw",
    "matches": [
      "*://www.dw.com/*"
    ],
    "excludeSelectors": [
      ".focus-menu-shown"
    ]
  },
  {
    "id": "v1-sentry",
    "matches": [
      "*://docs.sentry.io/*"
    ],
    "additionalExtraInlineSelectors": [
      ".term-wrapper",
      "span.description"
    ]
  },
  {
    "id": "v1-openai-blog",
    "matches": [
      "https://openai.com/blog/*"
    ],
    "stayOriginalTagsRemove": [
      "CODE"
    ]
  },
  {
    "id": "v1-urlcomment",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      "meta[name='generator'][content^='Discourse']"
    ],
    "additionalExcludeSelectors": [
      ".username",
      ".post-infos",
      ".topic-category",
      ".topic-timeline",
      ".topic-map",
      ".topic-list-header",
      ".number",
      ".activity"
    ],
    "additionalExtraBlockSelectors": [
      "header ol li a"
    ],
    "additionalInjectedCss": [
      "header.d-header {height: 6em !important;}",
      ".topic-list .main-link .raw-topic-link > font {pointer-events:unset!important;}"
    ]
  },
  {
    "id": "v1-feedly",
    "matches": [
      "*://feedly.com/*"
    ],
    "excludeSelectors": [
      ".Leftnav"
    ],
    "additionalInjectedCss": [
      ".TitleOnlyLayout, .SelectedEntryScroller > div { height:unset !important; }",
      ".EntrySummary--u4, .EntrySummary--u5 { -webkit-line-clamp: unset;max-height:unset; }",
      ".EntryTitleLink { -webkit-line-clamp: unset; }",
      ".SelectedEntryScroller > div :nth-child(2) :last-child { -webkit-line-clamp: unset !important; }"
    ]
  },
  {
    "id": "v1-whatsapp",
    "matches": [
      "*://web.whatsapp.com/*"
    ],
    "selectors": [
      "._akbu",
      "[role=list]",
      ".copyable-text",
      ".quoted-mention"
    ],
    "additionalExcludeSelectors": [
      "[aria-hidden=true]"
    ],
    "additionalExtraInlineSelectors": [
      ".x1lliihq"
    ],
    "wrapperPrefix": "\n",
    "wrapperSuffix": "<br/>",
    "enableRichTranslate": false
  },
  {
    "id": "v1-bing",
    "matches": [
      "https://*.bing.com/search*"
    ],
    "additionalExcludeSelectors": [
      ".tptxt"
    ],
    "extraInlineSelectors": [
      "a",
      "i"
    ],
    "additionalInjectedCss": [
      "[class*='lineclamp'], .b_title { -webkit-line-clamp:unset; }",
      ".b_gwaDl, .b_snipwithnsl { height:unset !important; }"
    ]
  },
  {
    "id": "v1-bingnews",
    "matches": [
      "https://*.bing.com/news/search*"
    ],
    "additionalInjectedCss": [
      ".newsitem .title { max-height: none; -webkit-line-clamp: 10 }",
      ".newsitem .snippet { max-height: none; -webkit-line-clamp: 10 }"
    ]
  },
  {
    "id": "v1-drizzle",
    "matches": [
      "*://orm.drizzle.team/*"
    ],
    "additionalExcludeSelectors": [
      "[class^='codetabs_tab']",
      ".npm__tab"
    ]
  },
  {
    "id": "v1-yahoo",
    "matches": [
      "*://*.yahoo.*/*"
    ],
    "additionalExcludeSelectors": [
      "._ys_jiqava",
      "#Col2-5-Rmp-Proxy",
      ".readmore",
      ".ticker-item-wrapper",
      ".ticker-list",
      ".footer"
    ],
    "additionalExtraBlockSelectors": [
      ".SIPGg",
      ".sc-kzMCTH.pSZXj"
    ],
    "likePreSelectors": [
      ".highLightSearchTarget",
      ".body-wrapper"
    ],
    "additionalInjectedCss": [
      "[class*='line-clamp'], h3.clamp {-webkit-line-clamp:unset!important;}",
      "#atomic .Mt\\(20px\\) {margin-top: 100px;}",
      "[class*='LineClamp'] {-webkit-line-clamp:unset;max-height:unset;}",
      "a[class*='js-content-viewer']> div[class*='Td\\(n\\)'] {overflow: scroll;}",
      "[class*='_ys_24482e'] {-webkit-line-clamp:unset;}",
      "#Aside > :first-child {overflow:scroll;}"
    ],
    "isTransformPreTagNewLine": true,
    "urlChangeDelay": 400
  },
  {
    "id": "v1-wsj",
    "matches": [
      "*://www.wsj.com/*",
      "*://cn.wsj.com/*"
    ],
    "excludeSelectors": [
      "header",
      "footer",
      "nav",
      "[aria-label='Markets summary']"
    ],
    "additionalExtraBlockSelectors": [
      ".series-nav__link-thumbnail"
    ],
    "additionalInjectedCss": [
      ".imt-target br {display:none;}",
      ".spcv_list-item .imt-target {display:inline-block;margin-top:8px;}"
    ]
  },
  {
    "id": "v1-businessinsider",
    "matches": [
      "*://www.businessinsider.com/*"
    ],
    "excludeSelectors": [
      "header",
      "nav",
      "section.live-updates-module"
    ]
  },
  {
    "id": "v1-goodreads",
    "matches": [
      "*://www.goodreads.com/*"
    ],
    "excludeSelectors": [
      ".badgeYear",
      ".gr-mediaBox__desc",
      ".bookVotedRow",
      ".minirating",
      "div[itemprop='aggregateRating']",
      ".wtrButtonContainer",
      ".RatingsHistogram__labelTitle",
      ".FollowButton",
      ".siteHeader__topLevelLink",
      "#books > thead",
      "td[class*='rating']",
      "td[class*='shelves']",
      "td[class*='date_read']",
      "td[class*='date_added']",
      "td[class*='actions']"
    ]
  },
  {
    "id": "v1-nytimes",
    "matches": [
      "*://www.nytimes.com/*"
    ],
    "excludeSelectors": [
      "#in-story-masthead"
    ],
    "additionalExcludeSelectors": [
      "[data-testid=user-header]",
      "[data-testid^='recommend-button']",
      "[data-testid=copy-link]",
      ".css-mydst6 > a"
    ],
    "injectedCss": [
      "a::after {position:relative!important;}",
      "footer {line-height: unset!important;;}"
    ]
  },
  {
    "id": "v1-bugskde",
    "matches": [
      "*://bugs.kde.org/*"
    ],
    "additionalExcludeSelectors": [
      ".bz_first_comment_head",
      ".bz_comment_head",
      ".related_actions"
    ],
    "excludeTagsRemove": [
      "svg",
      "PRE"
    ]
  },
  {
    "id": "v1-plati",
    "matches": [
      "*://plati.market/*"
    ],
    "additionalInjectedCss": [
      ".card .custom-link {-webkit-line-clamp: unset !important;}"
    ]
  },
  {
    "id": "v1-bmvrmarseille",
    "matches": [
      "*://www.bmvr.marseille.fr/*"
    ],
    "additionalInjectedCss": [
      "a > div { display:block; }",
      "[style*='358px;'] { width: 33.3333%; height: auto; padding: 0px; position: relative; margin: 0px; }"
    ],
    "globalAttributes": {
      "#app": {
        "class": ""
      }
    }
  },
  {
    "id": "v1-piai",
    "matches": [
      "*://pi.ai/talk*"
    ],
    "additionalInjectedCss": [
      "[class*='text-brand-green'] { flex-direction:column; }"
    ]
  },
  {
    "id": "v1-claudeai",
    "matches": [
      "*://claude.ai/*"
    ],
    "excludeSelectors": [
      ".code-block__code",
      "pre"
    ],
    "additionalExcludeSelectors": [
      "[data-cds='Icon']"
    ],
    "injectedCss": [
      "[data-testid='chat-menu-trigger'] br {display:none;}",
      "[data-test-render-count] {overflow: scroll;}"
    ]
  },
  {
    "id": "v1-feishu",
    "matches": [
      "*://*.feishu.cn/*",
      "*://*.larkoffice.com/*",
      "*://*.larksuite.com/*"
    ],
    "additionalExcludeSelectors": [
      ".catalogue__list"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-gitbook",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      ".gitbook-root"
    ],
    "additionalExcludeSelectors": [
      "[spellcheck='false']"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-mitre",
    "matches": [
      "*://cwe.mitre.org/*"
    ],
    "additionalInjectedCss": [
      "span.list_entry { height: unset; }"
    ]
  },
  {
    "id": "v1-kaggle",
    "matches": [
      "*://www.kaggle.com/*"
    ],
    "additionalExcludeSelectors": [
      ".sc-kHItYk.kCjSZT",
      ".sc-hagvSa.guBIfV",
      ".sc-jhZTHU.btgPPn",
      "#editor-sidebar-scroll-container"
    ],
    "additionalInjectedCss": [
      ".km-listitem--large {height:unset !important;}",
      ".km-listitem--large .jWyUHl {height:unset !important;}",
      "[role=listitem] {overflow:scroll;}",
      "[role=listitem] div {-webkit-line-clamp:unset;}",
      "[class*='km-listitem--medium'] {height:unset !important;}",
      ".MuiListItem-root a > div :nth-child(2) {height:unset !important;}"
    ],
    "excludeTags": [
      "i",
      "button"
    ]
  },
  {
    "id": "v1-ieeexplore",
    "matches": [
      "*://ieeexplore.ieee.org/*"
    ],
    "excludeMatches": [
      "*://ieeexplore.ieee.org/*/getPDF.jsp*"
    ],
    "stayOriginalSelectors": [
      "a[ref-type]",
      ".inline-formula",
      ".display-formula"
    ]
  },
  {
    "id": "v1-cnn",
    "matches": [
      "*://*.cnn.com/*"
    ],
    "additionalExcludeSelectors": [
      ".ad-slot-header__wrapper",
      "#pageFooter"
    ]
  },
  {
    "id": "v1-githubblog",
    "matches": [
      "*://github.blog/*"
    ],
    "additionalInjectedCss": [
      ".font-mktg { word-break:normal; }"
    ]
  },
  {
    "id": "v1-uni-trier",
    "matches": [
      "*://dblp.uni-trier.de/*"
    ],
    "selectors": [
      "h1",
      "h2",
      ".title",
      ".external",
      "dd p"
    ],
    "excludeSelectors": [
      ".side-column"
    ]
  },
  {
    "id": "v1-bilibili",
    "matches": [
      "*://www.bilibili.com/*"
    ],
    "additionalExcludeSelectors": [
      ".bpx-player-subtitle-panel-text",
      ".bili-video-card__info--author, .bili-video-card__info--date",
      "#pictures,#note,#info,#footer,#expander-footer,.playinfo,.upname,#bilibili-player"
    ]
  },
  {
    "id": "v1-docs-swift",
    "matches": [
      "*://docs.swift.org/*"
    ],
    "selectors": [
      ".content",
      "#menu"
    ]
  },
  {
    "id": "v1-forums.zotero",
    "matches": [
      "*://forums.zotero.org/*"
    ],
    "selectors": [
      ".page-sidebar",
      ".page-content"
    ]
  },
  {
    "id": "v1-pubmed",
    "matches": [
      "*://pubmed.ncbi.nlm.nih.gov/*",
      "*://pubmed*.pubmed*/*",
      "*://*.ncbi.nlm.nih.gov/*"
    ],
    "excludeMatches": [
      "*://*.ncbi.nlm.nih.gov/*.pdf*",
      "*://pubmed*.pubmed*/*.pdf*"
    ],
    "excludeSelectors": [
      ".docsum-journal-citation",
      ".citation-part",
      ".docsum-authors",
      ".top-wrapper",
      ".article-source",
      ".citation-doi",
      ".identifiers",
      ".cite",
      ".share",
      ".arrow-link",
      ".multiple-results-actions",
      ".sort-dropdown .option-label",
      ".display-options .button-label",
      ".actions-buttons.sidebar",
      ".title-copy"
    ],
    "additionalExtraBlockSelectors": [
      ".mixed-citation"
    ],
    "mutationExcludeSelectors": [
      "#Scholarscope_HighlightContent",
      "#Scholarscope_HighlightContent span"
    ],
    "injectedCss": [
      "#Scholarscope_HighlightOrigin > p font, #Scholarscope_HighlightContent > p font {display: inline!important;}",
      "#Scholarscope_HighlightOrigin > p font br, #Scholarscope_HighlightContent > p font br {display: none!important;}",
      ".title-translate {display:block;}",
      ".imt-target br {display:none;}",
      ".imt-target {content-visibility:auto;}"
    ],
    "enableRichTranslate": true,
    "globalAttributes": {
      "#Scholarscope_HighlightContent": {
        "class": ""
      },
      "#Scholarscope_HighlightOrigin": {
        "class": "Scholarscope_HighlightContents"
      }
    }
  },
  {
    "id": "v1-chosun",
    "matches": [
      "*://www.chosun.com/*"
    ],
    "injectedCss": [
      "body {word-break: unset!important;}"
    ]
  },
  {
    "id": "v1-yna",
    "matches": [
      "*://*.yna*/*"
    ],
    "injectedCss": [
      "font > br {display:none}"
    ],
    "additionalInjectedCss": [
      "a, strong { max-height:unset;-webkit-line-clamp:unset;height:unset;white-space:unset; }",
      "div, p, li, .item-box01, .news-con { height:unset;max-height:unset;-webkit-line-clamp:unset; }"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-digitimes",
    "matches": [
      "*://www.digitimes.com/*"
    ],
    "additionalExcludeSelectors": [
      ".main-nav-frame",
      ".sub-header-wrapper",
      ".footer",
      ".date"
    ],
    "additionalInjectedCss": [
      "a, .title, .abstract, .display-5, .top { max-height:unset;-webkit-line-clamp:unset;height:unset;white-space:unset; }"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-vdi-nachrichten",
    "matches": [
      "*://www.vdi-nachrichten.com/*"
    ],
    "additionalExcludeSelectors": [
      ".header-menu__item > a",
      ".linkbar__item",
      ".header__button-group"
    ]
  },
  {
    "id": "v1-htdp",
    "matches": [
      "*://htdp.org/*"
    ],
    "stayOriginalSelectors": [
      ".RktIn"
    ],
    "excludeTags": [
      "blockquote"
    ]
  },
  {
    "id": "v1-docusaurus",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      "#__docusaurus"
    ],
    "additionalExcludeSelectors": [
      ".DocSearch-Modal"
    ],
    "additionalExtraBlockSelectors": [
      ".hash-link"
    ]
  },
  {
    "id": "v1-mercari",
    "matches": [
      "*://*.mercari.com/*"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-qqmail",
    "matches": [
      "*://*.mail.qq.com/*"
    ],
    "additionalExcludeSelectors": [
      ".xmail-cmp-account"
    ],
    "additionalInjectedCss": [
      ".mail-list-page-wide-item { height:unset; }"
    ]
  },
  {
    "id": "v1-pubs.rsc.org",
    "matches": [
      "*://pubs.rsc.org/*"
    ],
    "excludeMatches": [
      "https://pubs.rsc.org/*/articlepdf/*"
    ],
    "additionalStayOriginalSelectors": [
      "[class*='eqn']"
    ]
  },
  {
    "id": "v1-indeed",
    "matches": [
      "*://*.indeed.com/*"
    ],
    "additionalInjectedCss": [
      "span, .css-19rjr9w.e1wnkr790 { max-height:unset;-webkit-line-clamp:unset;height:unset;white-space:unset; }"
    ],
    "excludeTagsRemove": [
      "BUTTON"
    ]
  },
  {
    "id": "v1-brutalist",
    "matches": [
      "*://brutalist.report/*"
    ],
    "selectors": [
      "li > a:first-child",
      "aside",
      "nav > a",
      "h1 > a",
      "h3 > a",
      "h2 >a"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-maxroll",
    "matches": [
      "*://maxroll.gg/*"
    ],
    "additionalExcludeSelectors": [
      "span[class^='text-opac'] + span[class^='text-']"
    ],
    "extraInlineSelectors": [
      ".d4t-sprite-icon",
      ".d4t-icon"
    ],
    "likePreSelectors": [
      ".poe-content"
    ],
    "injectedCss": [
      "font {font-family: sans-serif !important;}",
      ".d4t-sprite-icon {display: unset !important;}"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-gradioappdocs",
    "matches": [
      "*://www.gradio.app/docs/*"
    ],
    "selectors": [
      "div.obj"
    ],
    "excludeSelectors": [
      "div#examples"
    ]
  },
  {
    "id": "v1-arca",
    "matches": [
      "*://arca.live/*"
    ],
    "additionalExcludeSelectors": [
      "span.user-info"
    ],
    "additionalInjectedCss": [
      ".vrow.column { height:unset !important; }",
      ".body .board-article .article-list .list-table .vrow.column .vcol { width:unset !important; }"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-chatpdf",
    "matches": [
      "*://www.chatpdf.com/*"
    ],
    "excludeSelectors": [
      ".pdf-viewer"
    ],
    "excludeSelectorsRemove": [
      ".notranslate"
    ]
  },
  {
    "id": "v1-app.element.io",
    "matches": [
      "*://app.element.io/*"
    ],
    "additionalExcludeSelectors": [
      ".mx_DisambiguatedProfile",
      ".mx_ReplyChain_wrapper",
      ".mx_ThreadSummary_replies_amount"
    ],
    "excludeSelectorsRemove": [
      ".notranslate"
    ]
  },
  {
    "id": "v1-mkdocs-material",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      ".md-container[data-md-component]"
    ],
    "selectors": [
      "article",
      ".md-sidebar__inner"
    ],
    "excludeSelectors": [
      ".dstack-termy-has-copy"
    ],
    "additionalInjectedCss": [
      ".md-sidebar__inner .imt-target {display: inline-flex;}"
    ]
  },
  {
    "id": "v1-termynal",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      "link[href*='termynal.css']"
    ],
    "additionalStayOriginalSelectors": [
      ".termy"
    ]
  },
  {
    "id": "v1-hub.logseq",
    "matches": [
      "*://hub.logseq.com/*"
    ],
    "additionalInjectedCss": [
      "[class*=':h-['] { height:unset; }"
    ]
  },
  {
    "id": "v1-epam",
    "matches": [
      "*://*.epam.com/*"
    ],
    "additionalExcludeSelectors": [
      "#blog-page-sidebar-wrapper"
    ],
    "additionalInjectedCss": [
      "[class*='ContentAnchorLinkList'] { word-break:unset; }"
    ],
    "excludeTagsRemove": [
      "BUTTON"
    ]
  },
  {
    "id": "v1-discussions.apple",
    "matches": [
      "*://discussions.apple.com/*"
    ],
    "additionalExcludeSelectors": [
      ".page-number"
    ]
  },
  {
    "id": "v1-www.sixthtone.com",
    "matches": [
      "*://www.sixthtone.com/*"
    ],
    "additionalExcludeSelectors": [
      "#footer",
      "[class^=index_time]",
      "[class^=index_anthorList]",
      "[class^=index_node]",
      "[class^=index_popupWrapper]"
    ]
  },
  {
    "id": "v1-forum.unity",
    "matches": [
      "*://forum.unity.com/*"
    ],
    "additionalExcludeSelectors": [
      ".bbCodeCode"
    ]
  },
  {
    "id": "v1-wattpad",
    "matches": [
      "*://www.wattpad.com/*"
    ],
    "additionalInjectedCss": [
      ".story-info .item-description { overflow: scroll; }"
    ],
    "excludeTagsRemove": [
      "PRE"
    ],
    "globalAttributes": {
      "header": {
        "translate": "unset;"
      }
    }
  },
  {
    "id": "v1-netflix",
    "matches": [
      "*://www.netflix.com/*"
    ],
    "additionalExcludeSelectors": [
      ".player-timedtext",
      ".source-cue"
    ],
    "additionalMutationExcludeSelectors": [
      ".player-timedtext *"
    ]
  },
  {
    "id": "v1-udemy",
    "matches": [
      "*://*.udemy.com/*"
    ],
    "additionalExcludeSelectors": [
      "[data-purpose='captions-cue-text']",
      ".shaka-text-container"
    ],
    "additionalMutationExcludeSelectors": [
      "[data-purpose='captions-cue-text'] *",
      ".shaka-text-container *"
    ]
  },
  {
    "id": "v1-iview",
    "matches": [
      "*://iview.abc.net.au/*"
    ],
    "excludeSelectors": [
      ".jwplayer",
      ".shaka-text-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".jwplayer *",
      ".shaka-text-container *"
    ]
  },
  {
    "id": "v1-marketsurge",
    "matches": [
      "*://marketsurge.investors.com/*"
    ],
    "excludeSelectors": [
      ".jwplayer"
    ],
    "additionalMutationExcludeSelectors": [
      ".jwplayer *"
    ]
  },
  {
    "id": "v1-nmaart",
    "matches": [
      "*://www.nma.art/*"
    ],
    "excludeSelectors": [
      ".video-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".video-container *"
    ]
  },
  {
    "id": "v1-wiley",
    "matches": [
      "*://*.wiley.com/*"
    ],
    "excludeMatches": [
      "*://onlinelibrary.wiley.com/action/downloadSupplement*",
      "*://onlinelibrary.wiley.com/doi/pdf/*",
      "*://onlinelibrary.wiley.com/doi/am-pdf/*"
    ],
    "additionalExcludeSelectors": [
      ".loa-authors",
      ".MuiBox-root > .MuiTypography-root.MuiTypography-body2"
    ]
  },
  {
    "id": "v1-patreon",
    "matches": [
      "*://www.patreon.com/*"
    ],
    "excludeSelectors": [
      ".video-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".video-container *"
    ],
    "likePreSelectors": [
      "[elevation='subtle'] .sc-brSvTw > :first-child > :first-child",
      ".cm-gBCCZY",
      "[data-tag='comment-body']"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-thaipbs",
    "matches": [
      "*://www.thaipbs.*/*",
      "*://players.brightcove.net/*"
    ],
    "excludeSelectors": [
      ".video-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".video-container *"
    ]
  },
  {
    "id": "v1-hstream",
    "matches": [
      "*://hstream.moe/*"
    ],
    "excludeSelectors": [
      ".video-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".video-container *"
    ]
  },
  {
    "id": "v1-zenva",
    "matches": [
      "*://academy.zenva.com/*"
    ],
    "excludeSelectors": [
      ".video-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".video-container *"
    ]
  },
  {
    "id": "v1-lowstresshandling",
    "matches": [
      "*://university.lowstresshandling.com/*"
    ],
    "excludeSelectors": [
      "div[data-vjs-player]"
    ],
    "additionalMutationExcludeSelectors": [
      "div[data-vjs-player] *"
    ]
  },
  {
    "id": "v1-apple",
    "matches": [
      "*://developer.apple.com/*"
    ],
    "additionalExcludeSelectors": [
      ".developer-video-player",
      ".vue-recycle-scroller"
    ],
    "additionalMutationExcludeSelectors": [
      ".developer-video-player *"
    ]
  },
  {
    "id": "v1-khanacademy",
    "matches": [
      "*://*.khanacademy.org/*"
    ],
    "additionalStayOriginalSelectors": [
      ".mathjax-wrapper"
    ]
  },
  {
    "id": "v1-nebula",
    "matches": [
      "*://nebula.tv/*"
    ],
    "additionalExcludeSelectors": [
      "[data-subtitles-container='true']"
    ],
    "additionalMutationExcludeSelectors": [
      "[data-subtitles-container='true'] *"
    ]
  },
  {
    "id": "v1-mangaplus-shueisha",
    "matches": [
      "*://mangaplus.shueisha.*/*"
    ],
    "additionalExcludeSelectors": [
      ".zao-surface"
    ]
  },
  {
    "id": "v1-zebrack-shueisha",
    "matches": [
      "*://zebrack-comic.shueisha.*/*",
      "*://mangamillion.shueisha.co.jp/*"
    ],
    "additionalExcludeSelectors": [
      ".eAvsta_root"
    ]
  },
  {
    "id": "v1-scholar.cnki.net",
    "matches": [
      "*://scholar.cnki.net/*"
    ],
    "additionalInjectedCss": [
      ".result .searchItem {height: auto!important;}"
    ]
  },
  {
    "id": "v1-news.talos-web",
    "matches": [
      "*://news.talos-web.com/*"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-kemono",
    "matches": [
      "*://kemono.su/*",
      "*://kemono.cr/*",
      "*://pawchive.pw/*"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-datalab.naver",
    "matches": [
      "*://datalab.naver.com/*"
    ],
    "additionalInjectedCss": [
      ".tab_list_area .list_itm {height: unset !important;}",
      ".section.main_tab_opt .select {height: unset !important;}"
    ]
  },
  {
    "id": "v1-championcross.jp",
    "matches": [
      "https://championcross.jp/*"
    ],
    "additionalInjectedCss": [
      "[class^='Original_section_title'] {overflow:hidden!important;}"
    ]
  },
  {
    "id": "v1-shonenjumpplus",
    "matches": [
      "*://shonenjumpplus.com/*",
      "*://viewer.heros-web.com/*",
      "*://comic-days.com/*",
      "*://www.corocoro.jp/*",
      "*://tonarinoyj.jp/*",
      "*://rimacomiplus.jp/*",
      "*://kuragebunch.com/*",
      "*://comic-gardo.com/*",
      "*://ichicomi.com/*",
      "*://rookie.shonenjump.com/*"
    ],
    "selectorMatches": [
      "img.page-image.js-page-image"
    ],
    "additionalInjectedCss": [
      "[class^='Original_section_title'] {overflow:hidden!important;}"
    ]
  },
  {
    "id": "v1-runoob",
    "matches": [
      "*://www.runoob.com/*"
    ],
    "additionalExcludeSelectors": [
      ".example_code"
    ]
  },
  {
    "id": "v1-pixiv",
    "matches": [
      "*://www.pixiv.net/*"
    ],
    "injectedCss": [
      "[id*='expandable-paragraph'] {max-height:unset!important;}"
    ]
  },
  {
    "id": "v1-nicovideo",
    "matches": [
      "*://seiga.nicovideo.*/watch/mg*"
    ],
    "additionalExcludeSelectors": [
      ".page"
    ],
    "additionalMutationExcludeSelectors": [
      ".stream_comment"
    ]
  },
  {
    "id": "v1-h5_nicovideo",
    "matches": [
      "*://sp.*.nicovideo.*/watch/mg*"
    ],
    "additionalMutationExcludeSelectors": [
      ".stream_comment"
    ]
  },
  {
    "id": "v1-writing.com",
    "matches": [
      "*://writing.com/*"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-page.kakao",
    "matches": [
      "*://page.kakao.com/*"
    ],
    "shadowRootSelectors": [
      "div[style^='visibility: visible'"
    ]
  },
  {
    "id": "v1-frontendmasters",
    "matches": [
      "*://frontendmasters.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-udacity",
    "matches": [
      "*://*.udacity.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-skillshare",
    "matches": [
      "*://www.skillshare.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-tubitv",
    "matches": [
      "*://tubitv.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-iaabcfoundation",
    "matches": [
      "*://learning.iaabcfoundation.org/*"
    ],
    "additionalExcludeSelectors": [
      "[data-testid=\"video-player\"]"
    ],
    "additionalMutationExcludeSelectors": [
      "[data-testid=\"video-player\"] *"
    ]
  },
  {
    "id": "v1-domestika",
    "matches": [
      "*://www.domestika.org/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-barrons",
    "matches": [
      "*://www.barrons.com/*"
    ],
    "additionalExtraInlineSelectors": [
      "article p span"
    ],
    "additionalInjectedCss": [
      "font.imt-target > br {display:none;}"
    ]
  },
  {
    "id": "v1-scrimba",
    "matches": [
      "*://scrimba.com/*"
    ],
    "injectedCss": [
      "[class*='trunc'] {-webkit-line-clamp: unset !important;}",
      ".tile {overflow: scroll;}"
    ]
  },
  {
    "id": "v1-hbomax",
    "matches": [
      "*://play.max.com/*",
      "*://play.hbomax.com/*",
      "*://www.hbomax.com/*"
    ],
    "additionalExcludeSelectors": [
      "[data-testid='playerContainer']",
      "[data-testid='CueBoxContainer']"
    ],
    "additionalMutationExcludeSelectors": [
      "[data-testid='playerContainer'] *",
      "[data-testid='CueBoxContainer'] *"
    ]
  },
  {
    "id": "v1-mindvalley",
    "matches": [
      "*://home.mindvalley.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-viki",
    "matches": [
      "*://www.viki.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-masterclass",
    "matches": [
      "*://www.masterclass.com/*",
      "*://learn.microsoft.com/*"
    ],
    "additionalExcludeSelectors": [
      ".mc-video--text-track"
    ],
    "additionalMutationExcludeSelectors": [
      ".mc-video--text-track *"
    ]
  },
  {
    "id": "v1-slideslive",
    "matches": [
      "*://slideslive.com/*"
    ],
    "additionalExcludeSelectors": [
      ".slp__video"
    ],
    "additionalMutationExcludeSelectors": [
      ".slp__video *"
    ]
  },
  {
    "id": "v1-viu",
    "matches": [
      "*://www.viu.com/*"
    ],
    "additionalExcludeSelectors": [
      ".bmpui-ui-viu-subtitle-overlay"
    ],
    "additionalMutationExcludeSelectors": [
      ".bmpui-ui-viu-subtitle-overlay *"
    ]
  },
  {
    "id": "v1-linkedin-learning",
    "matches": [
      "*://www.linkedin.com/learning/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ],
    "additionalInjectedCss": [
      ".linked-area *, .e2049567 {max-height: unset !important;-webkit-line-clamp:unset;}"
    ]
  },
  {
    "id": "v1-linkin",
    "matches": [
      "*://*.linkedin.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ],
    "additionalInjectedCss": [
      ".linked-area *, .e2049567 {max-height: unset !important;-webkit-line-clamp:unset;}"
    ]
  },
  {
    "id": "v1-kanopy",
    "matches": [
      "*://*.kanopy.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-iflix",
    "matches": [
      "*://www.iflix.com/*",
      "*://wetv.vip/*"
    ],
    "additionalExcludeSelectors": [
      ".text-track"
    ],
    "additionalMutationExcludeSelectors": [
      ".player-wrapper *"
    ]
  },
  {
    "id": "v1-app.rapidlaunch.wtf",
    "matches": [
      "*://app.rapidlaunch.wtf/*"
    ],
    "additionalExcludeSelectors": [
      "div.border-b.border-gray-700\\/50.flex",
      "a.text-blue-400",
      ".flex.items-center.text-xs.text-gray-400",
      ".flex.items-center.gap-1\\.5.mb-1"
    ],
    "injectedCss": [
      ".max-h-24 { max-height: unset !important; }",
      ".line-clamp-2 {-webkit-line-clamp: unset !important;}"
    ]
  },
  {
    "id": "v1-letsjelly",
    "matches": [
      "*://app.letsjelly.com/*"
    ],
    "selectors": [
      ".message-content",
      ".h1-subject-button",
      ".cil-subject",
      ".cil-body-wrapper",
      ".text-body"
    ]
  },
  {
    "id": "v1-imdb",
    "matches": [
      "*://www.imdb.com/*",
      "*://m.imdb.com/*"
    ],
    "additionalExcludeSelectors": [
      ".jw-text-track-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".jw-text-track-container *"
    ],
    "additionalInjectedCss": [
      "[class*=overflow] {max-height:unset!important;}"
    ]
  },
  {
    "id": "v1-foxnews-video",
    "matches": [
      "https://static.foxnews.com/static/orion/html/video/iframe/vod.html*"
    ],
    "additionalExcludeSelectors": [
      "#player"
    ],
    "additionalMutationExcludeSelectors": [
      "#player *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-quark",
    "matches": [
      "*://pan.quark.*/*"
    ],
    "additionalExcludeSelectors": [
      ".video-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".video-container *"
    ]
  },
  {
    "id": "v1-ocrtraining",
    "matches": [
      "*://ocrtraining.cit.nih.gov/*",
      "*://videocast.nih.gov/*"
    ],
    "additionalExcludeSelectors": [
      "#videocastPlayer"
    ],
    "additionalMutationExcludeSelectors": [
      "#videocastPlayer *"
    ]
  },
  {
    "id": "v1-espn",
    "matches": [
      "*://*.espn.com/*"
    ],
    "additionalExcludeSelectors": [
      "#fittPageContainer"
    ],
    "additionalMutationExcludeSelectors": [
      "#fittPageContainer *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-anthropic-course",
    "matches": [
      "*://anthropic.skilljar.com/*"
    ],
    "additionalExcludeSelectors": [
      ".section-container.tabs > section > .title"
    ],
    "additionalInjectedCss": [
      ".lesson-modular {height:unset;}",
      "#curriculum-list .lesson-modular {height:auto!important;}",
      "#curriculum-list .lesson-modular .lesson-row {height:auto!important;width:100%;}",
      "#curriculum-list .lesson-modular .title {position:static!important;height:auto!important;width:auto!important;white-space:normal!important;margin-left:44px;}"
    ]
  },
  {
    "id": "v1-orchestraltools",
    "matches": [
      "*://www.orchestraltools.com/*"
    ],
    "injectedCss": [
      ".imt-target *, .imt-target {font-size: inherit !important;}"
    ]
  },
  {
    "id": "v1-fmoviesz",
    "matches": [
      "*://fmovies24.to/*",
      "*://*.fmovies.co/*",
      "*://vidplay.online/*",
      "*://c8365730d4.nl/*",
      "*://kerapoxy.cc/*",
      "*://vid41c.site/*",
      "https://*/*sub.info=*fmovies24.to*",
      "https://*/*sub.info=*bflixhd.to*",
      "*://mcloud.vvid30c.site/*",
      "*://rabbitstream.net/*",
      "*://kerolaunochan.*/*",
      "*://megacloud.*/*",
      "*://netusa.xyz/*",
      "*://cdnstreame.net/*",
      "*://9animetv.to/*",
      "*://hianime.to/*",
      "*://videostr.net/*",
      "*://anthropic.skilljar.com/*",
      "*://streameeeeee.site/*"
    ],
    "additionalExcludeSelectors": [
      ".jw-wrapper"
    ],
    "additionalMutationExcludeSelectors": [
      ".jw-wrapper *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-dailymotion",
    "matches": [
      "*://*.dailymotion.com/*"
    ],
    "additionalExcludeSelectors": [
      ".player"
    ],
    "additionalMutationExcludeSelectors": [
      ".player *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-crunchyroll",
    "matches": [
      "*://*.crunchyroll.com/*"
    ],
    "additionalExcludeSelectors": [
      "#vilos"
    ],
    "additionalMutationExcludeSelectors": [
      "#vilos *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-osmosis",
    "matches": [
      "*://*.osmosis.org/*"
    ],
    "additionalExcludeSelectors": [
      "#video-player-container"
    ],
    "additionalMutationExcludeSelectors": [
      "#video-player-container *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-pbs",
    "matches": [
      "*://*.pbs.org/*"
    ],
    "additionalExcludeSelectors": [
      ".wrapper"
    ],
    "additionalMutationExcludeSelectors": [
      ".wrapper *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-internetfundamentals",
    "matches": [
      "*://internetfundamentals.com/*"
    ],
    "additionalExcludeSelectors": [
      "#vjs_video_3"
    ],
    "additionalMutationExcludeSelectors": [
      "#vjs_video_3 *"
    ]
  },
  {
    "id": "v1-mgtv",
    "matches": [
      "*://w.mgtv.com/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-themotionmagic",
    "matches": [
      "*://player.hotmart.com/*"
    ],
    "selectorMatches": [
      "iframe[src*='player.hotmart.com']"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-movie-web",
    "matches": [
      "*://movie-web.app/media*",
      "*://movie-web-me.vercel.app/media*",
      "*://*.vidbinge.com/*",
      "*://vidsrc.xyz/*"
    ],
    "additionalExcludeSelectors": [
      "#root"
    ],
    "additionalMutationExcludeSelectors": [
      "#root *"
    ]
  },
  {
    "id": "v1-deeplearning",
    "matches": [
      "*://learn.deeplearning.ai/*"
    ],
    "additionalExcludeSelectors": [
      "[data-layout=\"video\"]"
    ],
    "additionalMutationExcludeSelectors": [
      "[data-layout=\"video\"] *"
    ]
  },
  {
    "id": "v1-weverse",
    "matches": [
      "*://weverse.io/*"
    ],
    "additionalExcludeSelectors": [
      ".pzp-pc__video"
    ],
    "additionalMutationExcludeSelectors": [
      ".pzp-pc__video *"
    ]
  },
  {
    "id": "v1-backrooms-wiki",
    "matches": [
      "*://backrooms-wiki.wikidot.com/*"
    ],
    "stayOriginalTagsRemove": [
      "TT"
    ]
  },
  {
    "id": "v1-hubspotvideo",
    "matches": [
      "*://*.hubspotvideo.com/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-quantinsti",
    "matches": [
      "*://quantra.quantinsti.com/*"
    ],
    "additionalExcludeSelectors": [
      "#vjs_video_3"
    ],
    "additionalMutationExcludeSelectors": [
      "#vjs_video_3 *"
    ]
  },
  {
    "id": "v1-paramountplus",
    "matches": [
      "*://*.paramountplus.com/*"
    ],
    "additionalExcludeSelectors": [
      ".aa-player-skin"
    ],
    "additionalMutationExcludeSelectors": [
      ".aa-player-skin *"
    ]
  },
  {
    "id": "v1-pluto",
    "matches": [
      "*://pluto.tv/*"
    ],
    "additionalExcludeSelectors": [
      ".video-player-layout"
    ],
    "additionalMutationExcludeSelectors": [
      ".video-player-layout *"
    ]
  },
  {
    "id": "v1-ted",
    "matches": [
      "*://www.ted.com/*"
    ],
    "additionalExcludeSelectors": [
      "#video"
    ],
    "additionalMutationExcludeSelectors": [
      "#video *"
    ]
  },
  {
    "id": "v1-devepicgames",
    "matches": [
      "*://dev.epicgames.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-poster"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-poster *"
    ]
  },
  {
    "id": "v1-hikaritv",
    "matches": [
      "*://boosterx.stream/*"
    ],
    "additionalExcludeSelectors": [
      ".jw-wrapper"
    ],
    "additionalMutationExcludeSelectors": [
      ".jw-wrapper *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-khflix",
    "matches": [
      "*://khflix.com/*",
      "*://watch.globaltv.com/*"
    ],
    "additionalExcludeSelectors": [
      "#video-playlist"
    ],
    "additionalMutationExcludeSelectors": [
      "#video-playlist *"
    ]
  },
  {
    "id": "v1-donghuaworld",
    "matches": [
      "*://dwserver.donghuaworld.com/*"
    ],
    "additionalExcludeSelectors": [
      ".jw-media"
    ],
    "additionalMutationExcludeSelectors": [
      ".jw-media *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-lecturio",
    "matches": [
      "*://app.lecturio.com/*"
    ],
    "additionalExcludeSelectors": [
      "#vjs_video_3"
    ],
    "additionalMutationExcludeSelectors": [
      "#vjs_video_3 *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-ganjingworld",
    "matches": [
      "*://www.ganjingworld.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vidPlayerWrap"
    ],
    "additionalMutationExcludeSelectors": [
      ".vidPlayerWrap *"
    ]
  },
  {
    "id": "v1-fautv",
    "matches": [
      "*://www.fau.tv/*"
    ],
    "additionalExcludeSelectors": [
      ".jw-wrapper"
    ],
    "additionalMutationExcludeSelectors": [
      ".jw-wrapper *"
    ]
  },
  {
    "id": "v1-vimeo",
    "matches": [
      "*://vimeo.com/*",
      "*://training.leveleffect.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vp-captions"
    ],
    "additionalMutationExcludeSelectors": [
      ".vp-captions *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-player.vimeo",
    "matches": [
      "https://player.vimeo.com/video/*",
      "https://embed.vhx.tv/videos/*",
      "*://www.physeo.com/*"
    ],
    "selectorMatches": [
      "iframe[src*='player.vimeo.com']"
    ],
    "additionalExcludeSelectors": [
      ".vp-captions-line"
    ],
    "additionalExtraBlockSelectors": [
      "span.vp-captions-line",
      "span[class^=CaptionsRenderer_]"
    ],
    "additionalMutationExcludeSelectors": [
      ".vp-captions *",
      ".vp-captions-line *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-laracasts.com",
    "matches": [
      "*://laracasts.com/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-tv.adobe",
    "matches": [
      "https://*.tv.adobe.com/*"
    ],
    "additionalExcludeSelectors": [
      ".mpc-player"
    ],
    "additionalMutationExcludeSelectors": [
      ".mpc-player *"
    ]
  },
  {
    "id": "v1-threejs-journey",
    "matches": [
      "*://threejs-journey.com/*"
    ],
    "additionalExcludeSelectors": [
      ".video-area"
    ],
    "additionalMutationExcludeSelectors": [
      ".video-area *"
    ]
  },
  {
    "id": "v1-codewithchris",
    "matches": [
      "*://learn.codewithchris.com/*",
      "*://*.rachelsenglishacademy.com/*",
      "*://www.unrealsenseiacademy.com/*",
      "*://www.comsol.com/video/*",
      "*://www.comsol.com/blogs/*"
    ],
    "additionalExcludeSelectors": [
      ".w-captions",
      ".w-captions-line > div > span"
    ],
    "additionalMutationExcludeSelectors": [
      ".w-captions *"
    ]
  },
  {
    "id": "v1-panopto",
    "matches": [
      "*://southampton.cloud.panopto.eu_no_subitle/*"
    ],
    "additionalExcludeSelectors": [
      ".primaryPlayer"
    ],
    "additionalMutationExcludeSelectors": [
      ".primaryPlayer *"
    ]
  },
  {
    "id": "v1-edx",
    "matches": [
      "*://*.edx.org/*",
      "*://courses.mitxonline.mit.edu/*",
      "*://courses.learn.mit.edu/*",
      "*://learn.learn.nvidia.com/*"
    ],
    "additionalExcludeSelectors": [
      ".closed-captions",
      ".wrapper-video-bottom-section",
      ".secondary-controls"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-ardmediathek",
    "matches": [
      "*://www.ardmediathek.*/*"
    ],
    "additionalExcludeSelectors": [
      ".ardplayer-viewport-addon-overlays"
    ],
    "additionalMutationExcludeSelectors": [
      ".ardplayer-viewport-addon-overlays *"
    ]
  },
  {
    "id": "v1-bbc-iplayer",
    "matches": [
      "https://www.bbc.*/iplayer*"
    ],
    "additionalExcludeSelectors": [
      ".player"
    ],
    "additionalMutationExcludeSelectors": [
      ".player *"
    ]
  },
  {
    "id": "v1-bbc-emp",
    "matches": [
      "https://emp.bbc.*/emp/*"
    ],
    "additionalExcludeSelectors": [
      ".p_accessibleHitArea"
    ],
    "additionalMutationExcludeSelectors": [
      ".p_accessibleHitArea *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-bbc",
    "matches": [
      "*://*.bbc.*/*"
    ],
    "additionalExcludeSelectors": [
      "section.module--languages",
      ".drop-capped",
      ".smp-toucan-player",
      "smp-subtitles",
      "#subtitle_subtitle2"
    ],
    "additionalMutationExcludeSelectors": [
      "[data-testid='media-player-container-landscape'] *"
    ]
  },
  {
    "id": "v1-zdf.de",
    "matches": [
      "*://www.zdf.de/*"
    ],
    "additionalExcludeSelectors": [
      ".zdfplayer-video-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".zdfplayer-video-container *"
    ]
  },
  {
    "id": "v1-disneyplus",
    "matches": [
      "*://www.disneyplus.com/*"
    ],
    "additionalExcludeSelectors": [
      ".dss-hls-subtitle-overlay"
    ],
    "additionalMutationExcludeSelectors": [
      ".dss-hls-subtitle-overlay *"
    ]
  },
  {
    "id": "v1-hulu",
    "matches": [
      "https://*.hulu.com/*",
      "https://*.hulu.*/*"
    ],
    "additionalExcludeSelectors": [
      ".PlayerMetadata__subTitle",
      ".CaptionBox"
    ]
  },
  {
    "id": "v1-youku.tv",
    "matches": [
      "*://www.youku.tv/*"
    ],
    "additionalExcludeSelectors": [
      "#subtitle"
    ],
    "additionalMutationExcludeSelectors": [
      "#subtitle *"
    ]
  },
  {
    "id": "v1-starz",
    "matches": [
      "*://www.starz.com/*"
    ],
    "additionalExcludeSelectors": [
      "starz-player"
    ],
    "additionalMutationExcludeSelectors": [
      "starz-player *"
    ]
  },
  {
    "id": "v1-rtve",
    "matches": [
      "*://www.rtve.*/*"
    ],
    "additionalInjectedCss": [
      ".errorHead * {font-size: 3.2rem!important;}"
    ]
  },
  {
    "id": "v1-www.iq.com",
    "matches": [
      "*://www.iq.com/*"
    ],
    "additionalExcludeSelectors": [
      ".iqp-subtitle"
    ],
    "additionalMutationExcludeSelectors": [
      ".iqp-subtitle *"
    ]
  },
  {
    "id": "v1-cbsnews",
    "matches": [
      "*://www.cbsnews.com/*"
    ],
    "additionalExcludeSelectors": [
      ".avia-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".avia-container *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-gaia",
    "matches": [
      "*://www.gaia.com/*"
    ],
    "additionalExcludeSelectors": [
      "video-js"
    ],
    "additionalMutationExcludeSelectors": [
      "video-js *"
    ]
  },
  {
    "id": "v1-medbridge",
    "matches": [
      "*://www.medbridge.com/*"
    ],
    "additionalExcludeSelectors": [
      "#player-video"
    ],
    "additionalMutationExcludeSelectors": [
      "#player-video *"
    ]
  },
  {
    "id": "v1-urplay",
    "matches": [
      "*://urplay.se/*"
    ],
    "additionalExcludeSelectors": [
      ".jw-media"
    ],
    "additionalMutationExcludeSelectors": [
      ".jw-media *"
    ]
  },
  {
    "id": "v1-medici",
    "matches": [
      "*://www.medici.tv/*"
    ],
    "additionalExcludeSelectors": [
      "#player-movie-page"
    ],
    "additionalMutationExcludeSelectors": [
      "#player-movie-page *"
    ]
  },
  {
    "id": "v1-asu",
    "matches": [
      "*://api.playposit.com/*"
    ],
    "additionalExcludeSelectors": [
      "#overlay-container"
    ],
    "additionalMutationExcludeSelectors": [
      "#overlay-container *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-gagaoolala-verticals",
    "matches": [
      "https://www.gagaoolala.com/*/verticals/watch/*"
    ],
    "additionalExcludeSelectors": [
      "#mvHero"
    ],
    "additionalMutationExcludeSelectors": [
      "#mvHero *"
    ]
  },
  {
    "id": "v1-gagaoolala",
    "matches": [
      "*://www.gagaoolala.com/*"
    ],
    "additionalExcludeSelectors": [
      "#gl-id-video-container"
    ],
    "additionalMutationExcludeSelectors": [
      "#gl-id-video-container *"
    ]
  },
  {
    "id": "v1-curiositystream",
    "matches": [
      "*://curiositystream.com/*"
    ],
    "additionalExcludeSelectors": [
      "[data-testid=\"video-player\"]"
    ],
    "additionalMutationExcludeSelectors": [
      "[data-testid=\"video-player\"] *"
    ]
  },
  {
    "id": "v1-shangpaacademy",
    "matches": [
      "*://shangpa-academy.mn.co/*"
    ],
    "additionalExcludeSelectors": [
      ".mighty-video-player-container"
    ],
    "additionalMutationExcludeSelectors": [
      ".mighty-video-player-container *"
    ]
  },
  {
    "id": "v1-codewithandrea",
    "matches": [
      "*://customer-*.cloudflarestream.com/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-ucdavis",
    "matches": [
      "*://aggievideo.canvas.ucdavis.edu/*"
    ],
    "additionalExcludeSelectors": [
      "[data-testid=\"video-player\"]"
    ],
    "additionalMutationExcludeSelectors": [
      "[data-testid=\"video-player\"] *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-f1tv",
    "matches": [
      "*://f1tv.formula1.com/*"
    ],
    "additionalExcludeSelectors": [
      "#main-embeddedPlayer"
    ],
    "additionalMutationExcludeSelectors": [
      "#main-embeddedPlayer *"
    ]
  },
  {
    "id": "v1-wwwformula1",
    "matches": [
      "*://www.formula1.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-datacamp",
    "matches": [
      "*://projector.datacamp.com/*"
    ],
    "additionalExcludeSelectors": [
      ".video"
    ],
    "additionalMutationExcludeSelectors": [
      ".video *"
    ]
  },
  {
    "id": "v1-imigresen-online",
    "matches": [
      "*://imigresen-online.imi.gov.my/*"
    ],
    "additionalExcludeSelectors": [
      "#clock"
    ]
  },
  {
    "id": "v1-orvehogar",
    "matches": [
      "*://www.orvehogar.com/*"
    ],
    "injectedCss": [
      "h3.vtex-product-summary-2-x-productNameContainer {height: unset!important;}"
    ]
  },
  {
    "id": "v1-coindesk",
    "matches": [
      "*://www.coindesk.com/*"
    ],
    "additionalExcludeSelectors": [
      "[data-subtitles-container='true']"
    ],
    "additionalMutationExcludeSelectors": [
      "[data-subtitles-container='true'] *"
    ]
  },
  {
    "id": "v1-dr",
    "matches": [
      "*://*.dr.dk/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display > div"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display > div *"
    ]
  },
  {
    "id": "v1-nrk",
    "matches": [
      "*://tv.nrk.no/*"
    ],
    "additionalExcludeSelectors": [
      "tv-player[data-testid=\"tv-player\"]"
    ],
    "additionalMutationExcludeSelectors": [
      "tv-player[data-testid=\"tv-player\"] *"
    ]
  },
  {
    "id": "v1-mediadelivery",
    "matches": [
      "*://iframe.mediadelivery.net/*"
    ],
    "additionalExcludeSelectors": [
      ".plyr__captions"
    ],
    "additionalMutationExcludeSelectors": [
      ".plyr__captions *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-tver",
    "matches": [
      "*://tver.jp/*"
    ],
    "additionalExcludeSelectors": [
      "div[class*=\"player_container\"]"
    ],
    "additionalMutationExcludeSelectors": [
      "div[class*=\"player_container\"] *"
    ]
  },
  {
    "id": "v1-updraft",
    "matches": [
      "*://updraft.cyfrin.io/*"
    ],
    "mainFrameMinTextCount": 0,
    "excludeTagsRemove": [
      "PRE"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-learningsap",
    "matches": [
      "*://learning.sap.com/*"
    ],
    "additionalExcludeSelectors": [
      ".playkit-subtitles"
    ],
    "additionalMutationExcludeSelectors": [
      ".playkit-subtitles"
    ]
  },
  {
    "id": "v1-feynmanlectures",
    "matches": [
      "*://www.feynmanlectures.caltech.edu/*"
    ],
    "additionalExcludeSelectors": [
      ".videoview"
    ],
    "additionalMutationExcludeSelectors": [
      ".videoview"
    ]
  },
  {
    "id": "v1-archivetoday",
    "matches": [
      "*://archive.today/*",
      "*://archive.ph/*",
      "*://archive.is/*",
      "*://archive.md/*"
    ],
    "additionalExcludeSelectors": [
      "#HEADER"
    ]
  },
  {
    "id": "v1-arxiv-vanity.com",
    "matches": [
      "*://www.arxiv-vanity.com/*"
    ],
    "additionalExcludeSelectors": [
      ".arxiv-vanity-wrapper"
    ]
  },
  {
    "id": "v1-fibery",
    "matches": [
      "*://the.fibery.io/*"
    ],
    "additionalStayOriginalSelectors": [
      ".entity-node-view-container"
    ],
    "excludeSelectorsRemove": [
      "[translate='no']"
    ]
  },
  {
    "id": "v1-bardgoogle",
    "matches": [
      "*://bard.google.com/*"
    ],
    "excludeSelectors": [
      "mat-sidenav",
      "div.capabilities-disclaimer",
      "#cdk-overlay-6",
      "message-actions button",
      ".mdc-button__label .ng-star-inserted",
      ".mdc-list-item__primary-text"
    ],
    "excludeTags": [
      "TITLE",
      "LINK",
      "SCRIPT",
      "STYLE",
      "TEXTAREA",
      "SVG",
      "G",
      "NOSCRIPT",
      "BASE",
      "PRE",
      "WBR",
      "RT",
      "RP",
      "META",
      "mat-tooltip-component"
    ],
    "isTranslateTitle": false,
    "excludeTagsRemove": [
      "BUTTON"
    ]
  },
  {
    "id": "v1-chatgoogle",
    "matches": [
      "*://chat.google.com/*"
    ],
    "selectors": [
      "[jsname=bgckF]"
    ]
  },
  {
    "id": "v1-gemini.google",
    "matches": [
      "*://gemini.google.com/*"
    ],
    "additionalInjectedCss": [
      "[data-test-id=conversation] {height: unset!important;}"
    ]
  },
  {
    "id": "v1-othergoogle",
    "matches": [
      "*://*.google.com/*",
      "*://dart.dev/*",
      "*://*.google/*",
      "*://*.googleapis.com/*"
    ],
    "additionalExcludeSelectors": [
      ".o_35",
      "[style*='Google Symbols']",
      "md-icon-button",
      ".material-symbols-outlined",
      ".cfc-result-card-table",
      ".material-symbols",
      ".gemini-large-text__overlay",
      "view-line",
      "#modelSelector",
      ".leaderboard-content",
      "#selected-count",
      "#selected-cat",
      ".GmuOkf,.d8aLif,.JYW4cc"
    ],
    "additionalAtomicBlockSelectors": [
      "p ms-cmark-node"
    ],
    "additionalExtraInlineSelectors": [
      "ms-cmark-node > strong > ms-cmark-node",
      "p ms-cmark-node",
      "span > button"
    ],
    "additionalInjectedCss": [
      ".scSearchSearch_results_listSearchresultslistsnippet { -webkit-line-clamp:unset;}"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-arxiv",
    "matches": [
      "https://browse.arxiv.org/*",
      "https://arxiv.org/html/*"
    ],
    "additionalExcludeSelectors": [
      ".desktop_header",
      "[class*='ltx_lst_language_']",
      "div.package-alerts",
      ".ltx_toclist",
      ".ltx_authors",
      ".ltx_bibliography"
    ],
    "enableRichTranslate": true
  },
  {
    "id": "v1-ar5iv",
    "matches": [
      "*://ar5iv.labs.arxiv.org/*"
    ],
    "additionalExcludeSelectors": [
      ".ltx_bibliography",
      ".ltx_tag.ltx_tag_item",
      ".ltx_listing.ltx_lstlisting.ltx_listing",
      ".ltx_eqn_table"
    ],
    "additionalStayOriginalSelectors": [
      ".ltx_note"
    ],
    "additionalExtraBlockSelectors": [
      ".ltx_p"
    ],
    "enableRichTranslate": true
  },
  {
    "id": "v1-jstor",
    "matches": [
      "*://www.jstor.org/*"
    ],
    "excludeMatches": [
      "*://www.jstor.org/stable/pdf*"
    ],
    "additionalExcludeSelectors": [
      ".audio-duration",
      "[data-qa='card-item-count']"
    ],
    "additionalInjectedCss": [
      ".card__heading { -webkit-line-clamp:unset; }",
      "search-results-vue-pharos-image-card, search-ui-pharos-image-card { display:flex; }",
      "search-results-vue-pharos-link { display:inline; }"
    ]
  },
  {
    "id": "v1-tandfonline",
    "matches": [
      "*://*.tandfonline.com/*"
    ],
    "additionalExtraInlineSelectors": [
      "span.off-screen"
    ]
  },
  {
    "id": "v1-bsky.app",
    "matches": [
      "https://bsky.app/*"
    ],
    "additionalExcludeSelectors": [
      "[data-testid^=homeScreenFeedTabs]",
      "[data-testid^=repostCount]",
      "[data-testid^=likeCount]",
      "[data-testid^=quoteCount]",
      "[data-testid^=replyBtn]",
      "[aria-label='View profile']"
    ],
    "additionalExtraInlineSelectors": [
      "a[role=link][href^='/hashtag/']",
      "[data-testid*=postThread] a[role=link]",
      "[data-feed-context] button",
      "[data-feed-context] a[role=link]"
    ],
    "likePreSelectors": [
      "[data-testid*=postThread] [data-word-wrap]",
      "[data-testid*=feedItem] [data-word-wrap]"
    ],
    "additionalInjectedCss": [
      ".r-xoduu5 {display:inline!important;}",
      "[style*='-webkit-line-clamp'] {-webkit-line-clamp:unset!important;}"
    ],
    "isTranslateTitle": false,
    "isTransformPreTagNewLine": true,
    "advanceTransformPreTagNewLine": true
  },
  {
    "id": "v1-peacocktv",
    "matches": [
      "*://*.peacocktv.com/*"
    ],
    "injectedCss": [
      ".video-player__subtitles__line > font, .video-player__subtitles__line:only-child {display:block;}"
    ]
  },
  {
    "id": "v1-jmir",
    "matches": [
      "*://*.jmir.org/*"
    ],
    "additionalStayOriginalSelectors": [
      ".article-content .footers"
    ],
    "additionalExtraInlineSelectors": [
      ".tooltiptext"
    ]
  },
  {
    "id": "v1-smzdm",
    "matches": [
      "*://www.smzdm.com/*"
    ],
    "additionalExcludeSelectors": [
      ".z-highlight",
      ".feed-block-info",
      ".z-feed-foot",
      ".feed-block-descripe",
      "#J_column_tab_box",
      ".crumbs"
    ],
    "additionalInjectedCss": [
      ".feed-block-title { height:unset }"
    ]
  },
  {
    "id": "v1-xiaohongshu.com",
    "matches": [
      "*://www.xiaohongshu.com/*"
    ],
    "additionalExcludeSelectors": [
      ".author-wrapper",
      ".info",
      ".side-bar",
      ".interactions",
      ".show-more",
      ".bottom-container",
      ".total",
      ".reds-sticky"
    ],
    "additionalInjectedCss": [
      "a.title { -webkit-line-clamp:3 }"
    ],
    "blockMinTextCount": 6
  },
  {
    "id": "v1-learnopengl",
    "matches": [
      "*://learnopengl.com/*"
    ],
    "additionalInjectedCss": [
      "function { position:relative;z-index:1000; }"
    ]
  },
  {
    "id": "v1-eightfold",
    "matches": [
      "*://*.eightfold.ai/*"
    ],
    "injectedCss": [
      ".flexbox {width:100%}"
    ]
  },
  {
    "id": "v1-chub.ai",
    "matches": [
      "*://chub.ai/*"
    ],
    "stayOriginalTagsRemove": [
      "CODE"
    ]
  },
  {
    "id": "v1-soundcloud",
    "matches": [
      "*://soundcloud.com/*"
    ],
    "additionalExcludeSelectors": [
      ".searchTitle__textContent",
      ".searchOptions__container",
      ".compactTrackListItem__additional",
      ".soundTitle__tagContainer",
      ".searchResultGroupHeading",
      ".sc-ministats-group",
      ".compactTrackList__moreLink",
      ".sound__soundActions"
    ],
    "injectedCss": [
      ".compactTrackListItem {height: unset !important;}"
    ]
  },
  {
    "id": "v1-section.blog.naver.com",
    "matches": [
      "*://section.blog.naver.com/*"
    ],
    "additionalExcludeSelectors": [
      ".comments",
      ".time"
    ],
    "additionalExtraBlockSelectors": [
      ".item",
      ".heading a",
      ".info_find a"
    ],
    "additionalInjectedCss": [
      ".text, .title_post, .text_post, p, strong, div { -webkit-line-clamp:unset;max-height:unset;height:unset; }"
    ]
  },
  {
    "id": "v1-gradio-app",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      "gradio-app"
    ],
    "additionalExcludeSelectors": [
      "[data-testid=\"block-label\"]",
      ".prose h1 + p",
      "#model_selector_md > div > div > span > h3",
      "table",
      ".tabs .md.svelte-8tpqd2.prose > p:nth-child(1)",
      ".tabs h4"
    ],
    "excludeTagsRemove": [
      "BUTTON"
    ]
  },
  {
    "id": "v1-hadoop.apache.org",
    "matches": [
      "*://hadoop.apache.org/*"
    ],
    "additionalExcludeSelectors": [
      ".xleft",
      ".xright",
      "#navcolumn"
    ]
  },
  {
    "id": "v1-docs.unity3d",
    "matches": [
      "*://docs.unity3d.com/*"
    ],
    "stayOriginalSelectors": [
      ".tooltip"
    ],
    "additionalInjectedCss": [
      ".imt-target .tooltiptext {display: none;}",
      ".imt-target .tooltip {cursor:pointer;border-bottom:unset;}"
    ]
  },
  {
    "id": "v1-docs.unity.cn",
    "matches": [
      "*://docs.unity.cn/*"
    ],
    "stayOriginalSelectors": [
      ".tooltip"
    ]
  },
  {
    "id": "v1-pubs.acs.org",
    "matches": [
      "*://pubs.acs.org/*"
    ],
    "excludeMatches": [
      "*://pubs.acs.org/doi/pdf*"
    ],
    "additionalExcludeSelectors": [
      ".articleHeaderDropzone2",
      "header"
    ],
    "stayOriginalTagsRemove": [
      "SUB",
      "SUP"
    ]
  },
  {
    "id": "v1-transformer-circuits.pub",
    "matches": [
      "*://transformer-circuits.pub/*"
    ],
    "additionalStayOriginalSelectors": [
      "d-cite"
    ]
  },
  {
    "id": "v1-liquipedia",
    "matches": [
      "*://liquipedia.net/*"
    ],
    "additionalExcludeSelectors": [
      ".carousel-item"
    ]
  },
  {
    "id": "v1-archiveofourown",
    "matches": [
      "*://archiveofourown.org/*",
      "*://ao3-cn.top/*"
    ],
    "additionalExcludeSelectors": [
      ".meta,.navigation,.byline,.pagination,.datetime,.stats",
      "#add_comment",
      "#footer",
      ".summary > h3",
      ".notes > h3"
    ],
    "additionalInjectedCss": [
      "sub {line-height: unset !important;}"
    ],
    "stayOriginalTagsRemove": [
      "SUB"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-bitwarden.com",
    "matches": [
      "*://bitwarden.com/*"
    ],
    "additionalExcludeSelectors": [
      ".status-widget__state"
    ]
  },
  {
    "id": "v1-www.ey.com",
    "matches": [
      "*://www.ey.com/*"
    ],
    "additionalInjectedCss": [
      ".up-rich-text__container {height: unset!important;}"
    ]
  },
  {
    "id": "v1-yodayo.chat",
    "matches": [
      "https://yodayo.com/*/chat/*"
    ],
    "additionalExtraBlockSelectors": [
      ".inline-flex span"
    ]
  },
  {
    "id": "v1-ipinfo",
    "matches": [
      "*://ipinfo.io/*"
    ],
    "additionalInjectedCss": [
      ".text-bali-hai-primary:last-child {display:none!important;}"
    ]
  },
  {
    "id": "v1-help.maxon.net",
    "matches": [
      "*://help.maxon.net/*"
    ],
    "additionalExcludeSelectors": [
      "#contentBody"
    ]
  },
  {
    "id": "v1-character.ai",
    "matches": [
      "*://character.ai/*"
    ],
    "additionalAtomicBlockSelectors": [
      ".auto-content",
      ".auto-content *",
      "#chat-messages > .group:first-child .prose *",
      "#chat-messages > .group:not(:first-child) .font-display *"
    ],
    "additionalExtraInlineSelectors": [
      ".auto-content",
      ".auto-content *",
      "#chat-messages > .group:first-child .prose *",
      "#chat-messages > .group:not(:first-child) .font-display *"
    ],
    "additionalInjectedCss": [
      ".imt-target br {display:none;}",
      "html[data-imt-mode=\"dual\"] .prose p {margin:0;}",
      ".swiper, .rah-static, [class*=max-h], .line-clamp-1 { overflow:scroll;-webkit-line-clamp:unset; }"
    ],
    "excludeTagsRemove": [
      "PRE"
    ],
    "stayOriginalTagsRemove": [
      "CODE"
    ]
  },
  {
    "id": "v1-queenslibrary.org",
    "matches": [
      "*://queenslibrary.org/*"
    ],
    "additionalExcludeSelectors": [
      "#Web-QBPL-Menu"
    ],
    "injectedCss": [
      "font.notranslate { all: unset!important;}"
    ]
  },
  {
    "id": "v1-ac.nowcoder",
    "matches": [
      "*://ac.nowcoder.com/*"
    ],
    "additionalExcludeSelectors": [
      ".answer-module",
      ".question-intr",
      ".language-list",
      ".question-oi"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-chromium",
    "matches": [
      "*://*.chromium.org/*"
    ],
    "additionalExcludeSelectors": [
      "ancestors-breadcrumbs",
      "depth-finder[role='tree']",
      "repository-detail",
      "issue-metadata-sidebar",
      "nav",
      ".bv2-event-user",
      ".b-description-heading",
      "b-attachment-viewer",
      "i"
    ],
    "additionalInjectedCss": [
      "font svg {display:none;}"
    ]
  },
  {
    "id": "v1-norichtranslate",
    "matches": [
      "*://www.omim.org/*",
      "*://*.nisanyanadlar.com/*",
      "*://www.360doc.cn/*"
    ],
    "enableRichTranslate": false
  },
  {
    "id": "v1-ffmpeg",
    "matches": [
      "*://ffmpeg.org/*"
    ],
    "additionalExcludeSelectors": [
      ".memproto",
      ".memtitle"
    ]
  },
  {
    "id": "v1-podcasts",
    "matches": [
      "*://podcasts.apple.com/*"
    ],
    "additionalExcludeSelectors": [
      ".detailed-play-button-wrapper"
    ],
    "additionalInjectedCss": [
      ".multiline-clamp { display: flex!important;flex-direction: column; }",
      ".headings__title, .powerswoosh__title, [data-testid=truncate-text] {-webkit-line-clamp:unset!important;}",
      ".show-artwork {height:fit-content!important;}",
      ".powerswoosh__lockup-details-container, .powerswoosh__chin, [data-testid=amp-review__text] {max-height:unset!important;height:unset!important;}",
      ".episode-hero__overlay {overflow:auto!important;}",
      "ul .multiline-clamp {display:unset!important;}"
    ]
  },
  {
    "id": "v1-duolingo",
    "matches": [
      "*://www.duolingo.com/*"
    ],
    "likePreSelectors": [
      "._3gSoe._35mGI"
    ],
    "enableRichTranslate": false,
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-sp-codesites",
    "matches": [
      "*://docs.wxwidgets.org/*"
    ],
    "additionalExcludeSelectors": [
      ".doxygen-awesome-fragment-wrapper"
    ],
    "additionalInjectedCss": [
      ".textblock p > font {display:flex;}"
    ]
  },
  {
    "id": "v1-wayfair",
    "matches": [
      "*://www.wayfair.com/*"
    ],
    "additionalInjectedCss": [
      "[data-enzyme-id=\"Collapse-Collapsible\"] {height:unset!important;}"
    ]
  },
  {
    "id": "v1-sphinx-rtd-theme",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      ".wy-nav-side"
    ],
    "excludeSelectors": [
      "header",
      "footer",
      "dt"
    ],
    "additionalStayOriginalSelectors": [
      ".math.notranslate"
    ]
  },
  {
    "id": "v1-followis",
    "matches": [
      "https://app.follow.is/feeds/*"
    ],
    "additionalExcludeSelectors": [
      ".bg-native",
      "main > div > div.h-full:first-child span"
    ],
    "additionalInjectedCss": [
      "[class*='line-clamp'] {-webkit-line-clamp:unset;}"
    ],
    "isTranslateTitle": false
  },
  {
    "id": "v1-svelte",
    "matches": [
      "*://svelte.dev/docs/*",
      "*://learn.svelte.dev/*"
    ],
    "selectors": [
      ".text"
    ]
  },
  {
    "id": "v1-gitpod",
    "matches": [
      "*://www.gitpod.io/docs/*"
    ],
    "selectors": [
      ".content-docs"
    ]
  },
  {
    "id": "v1-service-now",
    "matches": [
      "*://*.service-now.com/*"
    ],
    "selectors": [
      "article",
      ".email-content",
      "section"
    ]
  },
  {
    "id": "v1-realpython",
    "matches": [
      "*://realpython.com/*"
    ],
    "selectors": [
      "h1",
      "h2",
      ".my-0",
      ".my-1",
      ".article-body",
      "table-of-contents",
      "#disqus_recommendations"
    ]
  },
  {
    "id": "v1-casino",
    "matches": [
      "*://www.casino.org/*"
    ],
    "additionalExcludeSelectors": [
      ".material-symbols-outlined"
    ]
  },
  {
    "id": "v1-wisdom",
    "matches": [
      "*://wisdom.nec.com/*"
    ],
    "additionalInjectedCss": [
      "a > font {width: max-content;}"
    ]
  },
  {
    "id": "v1-img-ob-src",
    "matches": [
      "*://imhentai.xxx/*",
      "*://www.webtoons.com/*",
      "*://m.webtoons.com/*",
      "*://about.webtoon.com/*"
    ],
    "additionalInjectedCss": [
      ".imt-target {font-size: initial;}"
    ]
  },
  {
    "id": "v1-www.acrobiosystems.com",
    "matches": [
      "*://www.acrobiosystems.com/*"
    ],
    "additionalInjectedCss": [
      ".productDetialDetail .productLink {overflow: hidden;}",
      ".productDetialDetail .productLink .box a {display: flex; justify-content: center; white-space: nowrap;}"
    ]
  },
  {
    "id": "v1-www.metacritic.com",
    "matches": [
      "*://www.metacritic.com/*"
    ],
    "additionalInjectedCss": [
      ".c-finderProductCard_info .c-finderProductCard_meta {display: block;}"
    ]
  },
  {
    "id": "v1-motrix.app",
    "matches": [
      "*://motrix.app/*"
    ],
    "additionalExcludeSelectors": [
      ".download-section__right .el-tabs__nav"
    ]
  },
  {
    "id": "v1-xgo",
    "matches": [
      "*://www.xgo.ing/*"
    ],
    "additionalInjectedCss": [
      "[class*='line-clamp'] {-webkit-line-clamp:unset !important;}"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-nebula.starbreeze",
    "matches": [
      "https://nebula.starbreeze.com/support"
    ],
    "additionalInjectedCss": [
      "main section>div {overflow-y:scroll !important;}",
      "main section>div::-webkit-scrollbar {display: none;width: 0px;background: transparent;}"
    ]
  },
  {
    "id": "v1-app.schildi.chat",
    "matches": [
      "*://app.schildi.chat/*"
    ],
    "additionalExcludeSelectors": [
      ".mx_DisambiguatedProfile",
      ".mx_MessageTimestamp",
      ".mx_EventTile_avatar"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-balthild",
    "matches": [
      "*://balthild.github.io/*"
    ],
    "additionalInjectedCss": [
      ".imt-target [aria-hidden=true] {display:none;}"
    ]
  },
  {
    "id": "v1-csust",
    "matches": [
      "*://tsgvpn2.csust.edu.cn/*"
    ],
    "additionalInjectedCss": [
      "h2 {font-size:unset;}"
    ]
  },
  {
    "id": "v1-translation-font-size-unset",
    "matches": [
      "*://m.yxlady.com/*",
      "*://web3.fireverseai.com/*"
    ],
    "additionalInjectedCss": [
      ".imt-target { font-size: unset; }"
    ]
  },
  {
    "id": "v1-curseforge",
    "matches": [
      "*://www.curseforge.com/*"
    ],
    "additionalInjectedCss": [
      ".project-card { height:unset;grid-template-rows: auto auto auto auto; }",
      ".project-card .description { height:unset;-webkit-line-clamp:unset; }",
      "ul.details-list { height:unset; }",
      ".project-card .categories { height:unset; }"
    ]
  },
  {
    "id": "v1-ml4vis",
    "matches": [
      "*://ml4vis.github.io/*"
    ],
    "additionalExcludeSelectors": [
      ".jss45"
    ],
    "additionalInjectedCss": [
      ".jss42 { height:unset; }",
      ".jss44 { max-height:unset; }"
    ]
  },
  {
    "id": "v1-www.dgl.ai",
    "matches": [
      "*://www.dgl.ai/*"
    ],
    "additionalExcludeSelectors": [
      "header"
    ]
  },
  {
    "id": "v1-monmouthcoffee",
    "matches": [
      "*://www.monmouthcoffee.*/*"
    ],
    "additionalExcludeSelectors": [
      "#basket"
    ]
  },
  {
    "id": "v1-sakura",
    "matches": [
      "*://www.sakura.fm/*"
    ],
    "additionalInjectedCss": [
      ".imt-target, .imt-target span { opacity: 1 !important; }"
    ]
  },
  {
    "id": "v1-bb-rich",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      "bb-rich-text-editor",
      ".bb-editor-root",
      ".ql-editor"
    ],
    "likePreSelectors": [
      "bb-rich-text-editor",
      ".bb-editor-wrapper",
      ".bb-editor-root",
      "#content-tab-panel-content"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-jddonline.com",
    "matches": [
      "*://jddonline.com/*"
    ],
    "additionalInjectedCss": [
      ".article-body {column-count:unset;-webkit-column-count:unset;-moz-column-count:unset;}"
    ]
  },
  {
    "id": "v1-novel-site",
    "matches": [
      "*://www.piaotia.com/*",
      "*://www.zhenhunxiaoshuo.com/*",
      "*://www.hetushu.com/*"
    ],
    "additionalInjectedCss": [
      ".centent ul { display: flex; }",
      ".centent ul li { height: unset !important; float: none !important; }",
      "article.excerpt { white-space: normal !important; overflow: visible !important; }",
      "#dir dd { white-space: normal !important; overflow: visible !important; }"
    ]
  },
  {
    "id": "v1-xianqihaotianmi",
    "matches": [
      "*://www.xianqihaotianmi.org/*"
    ],
    "additionalInjectedCss": [
      ".list-charts { display: flex; flex-wrap: wrap; }",
      ".list-charts li { white-space: normal !important; overflow: visible !important; }"
    ]
  },
  {
    "id": "v1-sobqg",
    "matches": [
      "*://www.sobqg.com/book/*"
    ],
    "additionalExcludeSelectors": [
      "#hot .g_book > span"
    ],
    "additionalInjectedCss": [
      "#volumes { display: flex; flex-wrap: wrap; }",
      "a.ell { white-space: normal !important; overflow: visible !important; }",
      "#hot .g_book > a > h3 { white-space: normal; overflow: visible; max-height: none; -webkit-line-clamp: none; }",
      "#hot .g_book { height: 330px; }"
    ]
  },
  {
    "id": "v1-luminousfox",
    "matches": [
      "*://www.luminousfox.com/book/*"
    ],
    "additionalInjectedCss": [
      "#detail_chapter .box_content ul li { height: unset !important; overflow: visible !important; }"
    ]
  },
  {
    "id": "v1-doupocangqiong",
    "matches": [
      "*://www.doupocangqiong.org/*"
    ],
    "additionalInjectedCss": [
      "#play_0 ul { display: grid; grid-template-columns: repeat(3, 1fr); }",
      "#play_0 ul li { height: unset !important; }"
    ]
  },
  {
    "id": "v1-proko",
    "matches": [
      "*://www.proko.com/*"
    ],
    "additionalExcludeSelectors": [
      ".proko-preview-statistic-wrap",
      ".lesson-instructors-wrap",
      ".proko-comments-item-title",
      ".proko-comments-item-vote-wrap",
      ".course-card__details .border-outline075",
      ".category-subscribe"
    ],
    "likePreSelectors": [
      "[prokoexpansiontextblock]"
    ],
    "additionalInjectedCss": [
      ".lesson-video-banner-skip, .lesson-title, .lesson-content, .course-card__details {height:unset!important;overflow:scroll;}",
      "[class*='clamp'], .course-card__description {-webkit-line-clamp:unset!important;overflow:unset;}",
      "proko-button {z-index:1;}",
      ".truncate {white-space:unset;}"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-vodtw",
    "matches": [
      "*://www.vodtw.com/book/*"
    ],
    "atomicBlockSelectors": [
      "dl dd a"
    ],
    "additionalInjectedCss": [
      "dl { display: flex; flex-wrap: wrap; }",
      "dl dd { white-space: normal !important; overflow: visible !important; }",
      "#info p { height: unset !important; }"
    ]
  },
  {
    "id": "v1-jwxs",
    "matches": [
      "*://www.jwxs.org/book/*"
    ],
    "additionalInjectedCss": [
      "#list dd { height: 5rem !important; line-height: unset !important; }",
      ".readbtn .chapterlist { margin: unset !important; }"
    ]
  },
  {
    "id": "v1-ceros",
    "matches": [
      "*://view.ceros.com/*"
    ],
    "additionalInjectedCss": [
      ".page-object.group > .page-object.text > p { height: 100% !important; overflow: auto !important; }"
    ]
  },
  {
    "id": "v1-aliexpress",
    "matches": [
      "*://*.aliexpress.*/*"
    ],
    "additionalExcludeSelectors": [
      "[class*='multi--price']"
    ],
    "additionalInjectedCss": [
      "[class*='multi--title'], .G7dOC {-webkit-line-clamp:unset;}"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-journals.aps",
    "matches": [
      "*://journals.aps.*/*"
    ],
    "additionalStayOriginalSelectors": [
      "button"
    ],
    "additionalExtraInlineSelectors": [
      "[class*='article'] button"
    ],
    "enableRichTranslate": false
  },
  {
    "id": "v1-mobalytics",
    "matches": [
      "*://mobalytics.gg/*"
    ],
    "additionalExtraInlineSelectors": [
      "p.xlpi6m9.x5qbwci.xw7yly9 span span"
    ],
    "likePreSelectors": [
      ".x1n2onr6.xb3r6kr.x5yr21d .x5yr21d"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-jeffyreader",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      "br-span"
    ],
    "additionalAtomicBlockSelectors": [
      "br-span"
    ]
  },
  {
    "id": "v1-batchunlimitheight",
    "matches": [
      "https://www.inven.co.kr/*",
      "*://*.grandefratello.mediaset.*/*"
    ],
    "additionalInjectedCss": [
      "li {height:unset!important;}",
      ".big_box, article .text, article .title {height:unset!important;}"
    ]
  },
  {
    "id": "v1-codeium",
    "matches": [
      "*://codeium.com/*"
    ],
    "additionalExcludeSelectors": [
      "nav a[class*=C]"
    ]
  },
  {
    "id": "v1-book-douban",
    "matches": [
      "*://book.douban.com/*"
    ],
    "additionalExcludeSelectors": [
      "a.author-name",
      "p.user > a",
      "div#collector > div > div[style^='padding-left'] > a",
      "div#info a"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-taobao",
    "matches": [
      "*://*.taobao.com/*"
    ],
    "additionalExcludeSelectors": [
      ".text-price",
      ".ww_conversation_list",
      ".good-entershop",
      ".site-nav-bd-l"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-graphcore",
    "matches": [
      "*://www.graphcore.ai/*"
    ],
    "additionalExcludeSelectors": [
      ".morph"
    ]
  },
  {
    "id": "v1-next_westlaw",
    "matches": [
      "*://*.next.westlaw.com/*"
    ],
    "additionalStayOriginalSelectors": [
      ".docLinkWrapper"
    ]
  },
  {
    "id": "v1-digitaltrends",
    "matches": [
      "*://www.digitaltrends.com/*"
    ],
    "additionalExtraBlockSelectors": [
      ".b-mem-post__title"
    ],
    "additionalInjectedCss": [
      ".b-mem__inner .b-mem-post:first-child h3 {-webkit-line-clamp: 2;}",
      ".b-mem__inner .b-mem-post:first-child .b-mem-post__excerpt {display:inline;}"
    ]
  },
  {
    "id": "v1-jscires",
    "matches": [
      "*://jscires.org/*"
    ],
    "additionalExcludeSelectors": [
      ".jatsa_contrib_info"
    ],
    "additionalExtraBlockSelectors": [
      ".jatsauthtab_title"
    ]
  },
  {
    "id": "v1-vaseven",
    "matches": [
      "*://www.vaseven.com/*"
    ],
    "additionalExcludeSelectors": [
      ".et_pb_main_blurb_image"
    ]
  },
  {
    "id": "v1-alphaxiv",
    "matches": [
      "*://www.alphaxiv.org/*"
    ],
    "likePreSelectors": [
      "[data-sentry-component=Response]",
      "[data-sentry-component=HTMLRenderer]"
    ],
    "additionalInjectedCss": [
      "[class*=line-clamp] {-webkit-line-clamp:unset;}"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-nexusmods",
    "matches": [
      "*://www.nexusmods.com/*"
    ],
    "excludeMatches": [
      "https://www.nexusmods.com/games/*"
    ],
    "additionalInjectedCss": [
      "[class*='line-clamp-'] {-webkit-line-clamp: unset!important; max-height: unset!important;}"
    ]
  },
  {
    "id": "v1-sp.nexusmods",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      ".next-container section [data-lexical-editor]"
    ],
    "likePreSelectors": [
      ".next-container section"
    ],
    "additionalInjectedCss": [
      "[class*='line-clamp'] {-webkit-line-clamp:unset!important;}"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-ollama",
    "matches": [
      "*://ollama.com/*"
    ],
    "additionalExcludeSelectors": [
      "#file-explorer",
      "span[x-test-search-response-title]",
      "a[x-test-model-name]",
      "span[x-test-size]",
      "span[x-test-capability]"
    ]
  },
  {
    "id": "v1-ya.ru",
    "matches": [
      "*://ya.ru/*"
    ],
    "additionalInjectedCss": [
      ".MMImage-Origin {display:none;}",
      ".MMImageContainer, .MMImageContainer > img {pointer-events:unset!important;}"
    ]
  },
  {
    "id": "v1-swaycloud",
    "matches": [
      "*://sway.cloud.microsoft/*"
    ],
    "additionalInjectedCss": [
      ".text_wrapper ul li {max-height:unset!important;}",
      ".container {overflow:scroll;}"
    ]
  },
  {
    "id": "v1-teacherspayteachers",
    "matches": [
      "*://www.teacherspayteachers.com/browse/*"
    ],
    "additionalInjectedCss": [
      ".ProductRowCard-module__cardTitleLink--YPqiC { display:unset !important; }"
    ]
  },
  {
    "id": "v1-claudeartifacts",
    "matches": [
      "*://claudeartifacts.com/*"
    ],
    "excludeSelectors": [
      "h1"
    ],
    "additionalExcludeSelectors": [
      "h3 + span.rounded-full",
      "[class='p-6 pt-0 flex justify-between items-center']",
      "[class='text-xs text-gray-500']"
    ],
    "additionalInjectedCss": [
      ".line-clamp-3 { -webkit-line-clamp: unset }"
    ]
  },
  {
    "id": "v1-1password",
    "matches": [
      "*://*.1password.com/*"
    ],
    "additionalExcludeSelectors": [
      ".secret-key"
    ]
  },
  {
    "id": "v1-descript",
    "matches": [
      "*://www.descript.com/*"
    ],
    "additionalExcludeSelectors": [
      "h1.home-hero"
    ],
    "additionalInjectedCss": [
      ".imt-target, .imt-target * {color:unset!important;}"
    ]
  },
  {
    "id": "v1-law.mit.edu",
    "matches": [
      "*://law.mit.edu/*"
    ],
    "additionalInjectedCss": [
      "@media screen and (min-width: 768px) { .pub-header-theme-light {top:-80% !important;} }"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-nextjs",
    "matches": [
      "*://nextjs.org/*"
    ],
    "additionalInjectedCss": [
      "html[data-imt-mode=\"dual\"] .styled-scrollbar ul li ul li ul li ul li a {white-space:nowrap!important;}",
      "html[data-imt-mode=\"dual\"] .styled-scrollbar ul li font.imt-target {text-align: right;width: 100%;}"
    ]
  },
  {
    "id": "v1-noon",
    "matches": [
      "*://www.noon.com/*"
    ],
    "additionalExcludeSelectors": [
      "[class*='priceContainer']",
      "[class*='ProductImageFooter']",
      "[class*='Nudges_nudges']"
    ],
    "additionalInjectedCss": [
      "[class*='ProductDetailsSection'] {-webkit-line-clamp:unset!important;}",
      "[class*='title'] {-webkit-line-clamp:unset!important;}"
    ]
  },
  {
    "id": "v1-klibs",
    "matches": [
      "*://klibs.io/*"
    ],
    "additionalExcludeSelectors": [
      "[class*='styles_footerWrapper']",
      "[class*='styles_searchFilterContainerWrapper']",
      "[class*='styles_headingWrapper']",
      "[class*='styles_navigation']",
      "[class*='styles_rightSideColumnWrapper']",
      ".breadcrumb"
    ],
    "additionalInjectedCss": [
      "[class*='styles_card'] {height:unset!important; -webkit-line-clamp:unset!important; max-height:unset!important;}"
    ]
  },
  {
    "id": "v1-androidpolice",
    "matches": [
      "*://www.androidpolice.com/*"
    ],
    "additionalExcludeSelectors": [
      ".author",
      ".w-total-info",
      ".images-header-menu-list",
      ".w-display-card-details",
      ".w-display-card-extra"
    ],
    "additionalInjectedCss": [
      ".display-card-title, .display-card-title * {height:unset!important;-webkit-line-clamp:unset!important;}"
    ]
  },
  {
    "id": "v1-doc2x",
    "matches": [
      "*://doc2x.com/*",
      "*://doc2x.noedgeai.com/*"
    ],
    "additionalExcludeSelectors": [
      "#md-scroll-top-dom"
    ]
  },
  {
    "id": "v1-mathsisfun",
    "matches": [
      "*://www.mathsisfun.com/*"
    ],
    "additionalStayOriginalSelectors": [
      ".center.large"
    ]
  },
  {
    "id": "v1-trade",
    "matches": [
      "*://axiom.trade/*"
    ],
    "additionalAtomicBlockSelectors": [
      "[class^=tweet-body_root] *"
    ],
    "additionalExtraInlineSelectors": [
      "[class^=tweet-body_root]"
    ]
  },
  {
    "id": "v1-pytorch",
    "matches": [
      "*://pytorch.org/*"
    ],
    "additionalExcludeSelectors": [
      ".hello-bar",
      "[data-cta='join']",
      ".with-down-arrow"
    ]
  },
  {
    "id": "v1-1688",
    "matches": [
      "*://www.1688.com/*"
    ],
    "additionalInjectedCss": [
      "[class^='defaultSubNav'], [class^='loginButton'] {height:unset!important;}",
      "[data-tracker='category'] > font {white-space:nowrap!important;}"
    ]
  },
  {
    "id": "v1-seller-tiktok",
    "matches": [
      "*://seller.tiktok.com/*",
      "*://seller-my.tiktok.com/*",
      "*://affiliate.tiktok*.com/*",
      "*://seller.*.tiktokglobalshop.com/*",
      "*://seller.tiktokshopglobalselling.com/*"
    ],
    "additionalExcludeSelectors": [
      ".chatd-message-userName"
    ],
    "additionalInjectedCss": [
      "[data-tid=m4b_overflow_text_multiply] {height:unset!important;-webkit-line-clamp:unset!important;}",
      "[class^=replyText], [class^=productItemInfo], [class^=reviewText] {height:unset!important;-webkit-line-clamp:unset!important;}"
    ],
    "excludeTagsRemove": [
      "PRE"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-ccfddl",
    "matches": [
      "*://ccfddl.com/*"
    ],
    "additionalExcludeSelectors": [
      "div.conf-timer > span[style^='color: black']"
    ]
  },
  {
    "id": "v1-pinboard",
    "matches": [
      "*://pinboard.in/*"
    ],
    "additionalInjectedCss": [
      "div.blurb_box, div.homepage_quad, div.signup_button {height: unset !important;}",
      "h1.magazine_title {line-height: 1.2 !important;}"
    ]
  },
  {
    "id": "v1-flutterdev",
    "matches": [
      "*://docs.flutter.dev/*",
      "*://docs.flutter.cn/*"
    ],
    "additionalExcludeSelectors": [
      "span.expander.material-symbols",
      "span.material-symbols"
    ]
  },
  {
    "id": "v1-dtmstation",
    "matches": [
      "*://www.dtmstation.com/*"
    ],
    "additionalExtraBlockSelectors": [
      ".entry-card-title,.entry-card-snippet"
    ],
    "additionalInjectedCss": [
      ".entry-card-title, .entry-card-snippet { -webkit-line-clamp: unset!important; max-height: unset!important;}"
    ]
  },
  {
    "id": "v1-ru-sites",
    "matches": [
      "*://www.wildberries.ru/*",
      "*://www.ozon.ru/*"
    ],
    "additionalExcludeSelectors": [
      ".product-card__tip--sale",
      "[data-widget='webStickyProducts']",
      ".price,[class^=priceWrap]",
      ".j-big-media-placements-block",
      "[class^='priceBlock'],[class^='product-card__rating'],[class^=productLinePrice],[class^=sizesList]",
      ".c35_3_16-a0,.pdp_jb1,.b5_6_3-a3,.tsHeadline600Large,.tsHeadline500Medium"
    ],
    "additionalInjectedCss": [
      ".product-page, .comment-card, .comment-card__message {block-size:unset!important;}",
      "[class^=supplierName], [class^=supplierName] * {white-space:unset;}",
      "[class*=categoryLinkNav] {width:min-content;}",
      ".bq03_5_3-a6, .bq03_5_3-a5, .a2p5_6_9-a0 {-webkit-line-clamp:unset!important;height:unset!important;}"
    ]
  },
  {
    "id": "v1-wistia-hook",
    "matches": [
      "*://agencysupremacy.io/*",
      "*://dynamous.ai/*",
      "*://dynamous.wistia.com/*",
      "*://academy.klaviyo.com/*"
    ],
    "additionalExcludeSelectors": [
      "div[data-handle='captions']"
    ],
    "additionalMutationExcludeSelectors": [
      "div[data-handle='captions'] *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-graphpad",
    "matches": [
      "*://www.graphpad.com/*"
    ],
    "additionalExcludeSelectors": [
      "div[data-handle='captions']"
    ],
    "additionalMutationExcludeSelectors": [
      "div[data-handle='captions'] *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-wistia",
    "matches": [
      "*://ahrefs.com/*",
      "*://*.wistia.net/*",
      "*://*.thinkific.com/*",
      "*://courses.kevinpowell.co/*",
      "*://learn.ni.com/*",
      "*://cgcookie.com/*",
      "*://academy.yoast.com/*",
      "*://courses.mavenanalytics.io/*",
      "*://apclassroom.collegeboard.org/*",
      "*://learn.getdbt.com/*"
    ],
    "selectorMatches": [
      ".wistia_embed"
    ],
    "additionalExcludeSelectors": [
      "div[data-handle='captions']"
    ],
    "additionalMutationExcludeSelectors": [
      "div[data-handle='captions'] *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-barotem",
    "matches": [
      "*://www.barotem.com/*"
    ],
    "additionalInjectedCss": [
      ".product_name {-webkit-line-clamp: unset!important;}",
      ".lists_goods_content > div {height: unset!important; min-height: 76px}",
      ".imt-target {font-family: sans-serif !important;}"
    ]
  },
  {
    "id": "v1-msn",
    "matches": [
      "*://www.msn.com/*"
    ],
    "additionalExcludeSelectors": [
      ".attribution",
      ".super-nav-container",
      "#follow-button",
      ".media-info-container",
      ".ad-label",
      ".provider-name",
      ".weather-container",
      ".money-info-content",
      "casual-games-card",
      ".match-data",
      ".me-stripe-container"
    ],
    "additionalInjectedCss": [
      ".root {overflow-y: scroll!important;}",
      ".heading {-webkit-line-clamp: unset!important;}",
      ".content .text {overflow-y: scroll !important;}"
    ]
  },
  {
    "id": "v1-edclub.com",
    "matches": [
      "*://www.edclub.com/*"
    ],
    "additionalExcludeSelectors": [
      ".vjs-text-track-display"
    ],
    "additionalMutationExcludeSelectors": [
      ".vjs-text-track-display *"
    ]
  },
  {
    "id": "v1-mediaspace",
    "matches": [
      "*://mediaspace.illinois.edu/*"
    ],
    "additionalExcludeSelectors": [
      ".playkit-overlay-action"
    ],
    "additionalMutationExcludeSelectors": [
      ".playkit-overlay-action  *"
    ]
  },
  {
    "id": "v1-nbcnews",
    "matches": [
      "*://www.nbcnews.com/*"
    ],
    "additionalExcludeSelectors": [
      ".jw-wrapper.jw-reset"
    ],
    "additionalMutationExcludeSelectors": [
      ".jw-wrapper.jw-reset *"
    ]
  },
  {
    "id": "v1-skool",
    "matches": [
      "*://www.skool.com/*"
    ],
    "additionalExcludeSelectors": [
      "[class^=styled__ShowMore]",
      "[class^=styled__UserNameText]",
      "[class^=styled__GroupNameWrapper]",
      "[class^=styled__ButtonWrapper]",
      "[class^=styled__LeaderboardsPreviewTitle]",
      "[class^=styled__ExpandRepliesWrapper]",
      "[class^=styled__GroupFeedLinkLabel]",
      "[class^=styled__HeaderLinks]",
      "[class^=styled__RecentActivityLabel]",
      "[class^=styled__PostedDate]",
      "[class^=styled__MemberInfo]",
      "[class^=styled__UserRoleTag]",
      "[class^=styled__DateAndLabelWrapper]",
      "[class^=styled__PinnedOverlay]",
      "[class^=styled__CommentsCount]",
      "[class^=styled__LastMessageTime]",
      "[class^=styled__LikeLabel]",
      "[class^=styled__TypographyWrapper]",
      "[class^=styled__MemberPercentage]",
      "[class^=styled__LevelBlockTitle]"
    ],
    "additionalInjectedCss": [
      ".erGJuk {max-height:unset!important;}"
    ],
    "excludeTagsRemove": [
      "PRE"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-futuretools",
    "matches": [
      "*://www.futuretools.io/*"
    ],
    "additionalInjectedCss": [
      ".collection-item-6 { height: unset !important; }"
    ]
  },
  {
    "id": "v1-ficbook.net",
    "matches": [
      "*://ficbook.net/*"
    ],
    "likePreSelectors": [
      "#content"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-xiaosaas",
    "matches": [
      "*://*.xiaosaas.com/*"
    ],
    "additionalExcludeSelectors": [
      "p.marginRight10",
      "p.marginLeft10"
    ],
    "stayOriginalTagsRemove": [
      "CODE"
    ]
  },
  {
    "id": "v1-jfrog",
    "matches": [
      "*://jfrog.com/*"
    ],
    "additionalStayOriginalSelectors": [
      ".readercontent-topic-codeblockcontainer"
    ]
  },
  {
    "id": "v1-freecodecamp",
    "matches": [
      "*://www.freecodecamp.org/*"
    ],
    "additionalExcludeSelectors": [
      ".monaco-mouse-cursor-text",
      ".challenge-preview"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']",
      "[role='code']"
    ]
  },
  {
    "id": "v1-kemono.cr",
    "matches": [
      "*://kemono.cr/*"
    ],
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-gta5-mods",
    "matches": [
      "*://www.gta5-mods.com/*"
    ],
    "additionalExcludeSelectors": [
      "#main-nav"
    ]
  },
  {
    "id": "v1-cooperativa",
    "matches": [
      "*://cooperativa.cl/*"
    ],
    "additionalInjectedCss": [
      "font.notranslate {display:unset!important}"
    ]
  },
  {
    "id": "v1-spicychat.ai",
    "matches": [
      "*://spicychat.ai/*"
    ],
    "isTranslateTitle": false
  },
  {
    "id": "v1-sdk-cooperate",
    "matches": [
      "*://pandaily.com/*"
    ],
    "additionalExcludeSelectors": [
      "[data-discover]",
      "header"
    ],
    "additionalExtraInlineSelectors": [
      "h3"
    ]
  },
  {
    "id": "v1-read.amazon",
    "matches": [
      "*://read.amazon.com/*",
      "*://read.amazon.co.jp/*"
    ],
    "additionalAtomicBlockSelectors": [
      "span.kg-a11y-rel[role=text]"
    ],
    "additionalExtraInlineSelectors": [
      "span.kg-a11y-rel[role=text]"
    ],
    "additionalInjectedCss": [
      "font { color:#333!important; white-space: pre-wrap;}",
      "p > font { position:absolute;left:0;right:0; }",
      ".kg-a11y-rel { background:white!important; }"
    ],
    "enableRichTranslate": false
  },
  {
    "id": "v1-mckinsey",
    "matches": [
      "*://www.mckinsey.com/*"
    ],
    "likePreSelectors": [
      "#interactive-bespoke-tech-trends-2025"
    ],
    "isTransformPreTagNewLine": true
  },
  {
    "id": "v1-dcinside",
    "matches": [
      "*://*.dcinside.com/*"
    ],
    "additionalExcludeSelectors": [
      ".num",
      ".time"
    ],
    "additionalInjectedCss": [
      ".time_best .typet_list li a {font-size:unset !important;}",
      "font {background:unset!important;padding:unset!important;}"
    ]
  },
  {
    "id": "v1-f95zone",
    "matches": [
      "*://f95zone.to/*"
    ],
    "additionalExcludeSelectors": [
      ".pageNavWrapper",
      ".message-userExtras",
      ".message-name"
    ]
  },
  {
    "id": "v1-tanstack",
    "matches": [
      "*://tanstack.com/*"
    ],
    "additionalMutationExcludeSelectors": [
      "[data-button-portal].absolute",
      "[data-button-portal].absolute *"
    ]
  },
  {
    "id": "v1-marquee-gs",
    "matches": [
      "*://marquee.gs.com/*"
    ],
    "additionalExcludeSelectors": [
      "[class*='article-header-sub-header']",
      "[role=img]"
    ]
  },
  {
    "id": "v1-toneking",
    "matches": [
      "*://www.toneking.com/*"
    ],
    "additionalInjectedCss": [
      "ul li {text-wrap:unset!important;}"
    ]
  },
  {
    "id": "v1-folo",
    "matches": [
      "*://app.folo.is/*"
    ],
    "additionalExcludeSelectors": [
      "[role=button]"
    ]
  },
  {
    "id": "v1-fontfmaily",
    "matches": [
      "*://skyvipservices.com/*",
      "*://book.novelpia.com/*"
    ],
    "additionalInjectedCss": [
      "font {display:block !important;}",
      "#book-box font {font-family:unset!important;}"
    ]
  },
  {
    "id": "v1-arena",
    "matches": [
      "*://lmarena.ai/*"
    ],
    "additionalExcludeSelectors": [
      "table"
    ]
  },
  {
    "id": "v1-murlok",
    "matches": [
      "*://murlok.io/*"
    ],
    "additionalInjectedCss": [
      ".vi-media-object {display:flex;}"
    ]
  },
  {
    "id": "v1-remove_em",
    "matches": [
      "*://git-scm.com/*",
      "*://models.com/*"
    ],
    "additionalStayOriginalSelectors": [
      "em"
    ]
  },
  {
    "id": "v1-vercel",
    "matches": [
      "*://vercel.com/*"
    ],
    "additionalExcludeSelectors": [
      "[class^=fade-in-words]"
    ]
  },
  {
    "id": "v1-moltbook",
    "matches": [
      "*://www.moltbook.com/*"
    ],
    "additionalExcludeSelectors": [
      "[class='flex items-center gap-1 sm:gap-2 text-[10px] sm:text-xs text-[#7c7c7c] mb-1.5 sm:mb-2 flex-wrap']",
      "[class='flex items-center gap-2 sm:gap-4 text-[10px] sm:text-xs text-[#7c7c7c]']",
      "[class='flex items-center gap-2 p-2 rounded-lg transition-all duration-200 group animate-fadeIn bg-gradient-to-r from-[#ffd700]/10 to-transparent hover:from-[#ffd700]/20']",
      "[class='flex flex-col items-center gap-0.5 sm:gap-1 text-center min-w-[32px] sm:min-w-[40px]']",
      "[class='bg-white border border-[#e0e0e0] rounded-lg overflow-hidden'] .p-2",
      "[class='text-xs text-[#818384] mb-2']",
      "[class='w-12 bg-[#161617] rounded-l-lg flex flex-col items-center py-3 text-sm']",
      "[class='bg-[#1a1a1b] px-4 py-3 flex items-center justify-between sticky top-[52px] z-40 rounded-t-lg border border-[#333] shadow-md']",
      "[class='flex items-center gap-3 text-xs text-[#818384]']",
      "a[class='text-[#d7dadc] font-medium hover:underline']"
    ],
    "additionalInjectedCss": [
      "[class*='line-clamp'] {-webkit-line-clamp:unset !important;}"
    ]
  },
  {
    "id": "v1-textsites",
    "matches": [
      "*://www.jjwxc.net/*"
    ],
    "mutationExcludeSelectors": [
      "#note_danmu_wrapper,#note_danmu_wrapper *"
    ]
  },
  {
    "id": "v1-dramawave-chartdrama",
    "matches": [
      "*://dramawave.chartdrama.com/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-common-text-track",
    "matches": [
      "*://www.typing.com/*",
      "*://*.video-stream-hosting.de/*",
      "*://*.thieme.de/*",
      "*://videos.sproutvideo.com/*",
      "*://www.ixl.com/*",
      "*://play.gumlet.io/*"
    ],
    "mainFrameMinTextCount": 0,
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-megaplay",
    "matches": [
      "*://megaplay.buzz/*"
    ],
    "additionalExcludeSelectors": [
      ".jw-wrapper"
    ],
    "additionalMutationExcludeSelectors": [
      ".jw-wrapper *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-common-vtt-jw",
    "matches": [
      "*://*.rottentomatoes.com/*",
      "*://www.brighttalk.com/*"
    ],
    "additionalExcludeSelectors": [
      ".jw-wrapper"
    ],
    "additionalMutationExcludeSelectors": [
      ".jw-wrapper *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-av-tib-eu",
    "matches": [
      "*://av.tib.eu/*"
    ],
    "additionalExcludeSelectors": [
      ".video-js"
    ],
    "additionalMutationExcludeSelectors": [
      ".video-js *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-kaltura",
    "matches": [
      "*://kaf.keats.kcl.ac.uk/*"
    ],
    "additionalExcludeSelectors": [
      ".playkit-subtitles, .playkit-subtitles *"
    ],
    "additionalMutationExcludeSelectors": [
      ".playkit-subtitles, .playkit-subtitles *"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-common-ebutt",
    "matches": [
      "*://www.tagesschau.de/*"
    ],
    "mainFrameMinTextCount": 0
  },
  {
    "id": "v1-autoheight",
    "matches": [
      "*://*.sooplive.*/*",
      "*://zen-browser.app/*",
      "*://message.alibaba.com/*",
      "*://erp.91miaoshou.com/*",
      "*://jddonline.com/*",
      "*://cis.vemic.com/*",
      "*://scripod.com/*",
      "*://drjoedispenza.com/*",
      "*://www.x-mol.com/*",
      "*://webvpn.bnu.*/*",
      "*://www.connectedpapers.com/*",
      "*://isappscience.org/*",
      "*://www.dtmstation.com/*",
      "*://kalshi.com/*",
      "*://engoo.com/*",
      "*://puchipurabu.com/*",
      "*://www.wildberries.ru/*",
      "*://m.163.com/*",
      "*://discord.com/discovery*",
      "*://zhenghedata.com/*",
      "*://yoeshop.ssweet.*/*",
      "*://sinocism.com/*",
      "*://*.z-lib.*/*",
      "*://duckduckgo.com/*",
      "*://www.postype.com/*",
      "*://rebang.today/*",
      "*://appsumo.com/*",
      "*://*.xiapibuy.*/*",
      "*://www.modelhub.com/*",
      "*://www.xvideos.com/*",
      "*://www.tripadvisor.com/*",
      "*://www.afreecatv.com/*",
      "*://getpocket.com/*",
      "https://you.com/search",
      "*://*.fiverr.com/*",
      "https://feeder.co/*",
      "*://time.com/*",
      "*://www.cnet.com/*",
      "*://www.nikkei.com/*",
      "*://dolmods.net/*",
      "*://detail.1688.com/*",
      "*://herdr.dev/*",
      "*://sysu.bohrium.com/*",
      "*://impeccable.style/*"
    ],
    "excludeMatches": [
      "https://followin.io/*"
    ],
    "selectorMatches": [
      "#plugin-product-comment",
      ".plugin-product-comment-collections"
    ],
    "additionalExcludeSelectors": [
      "[class*='paper-author'],[class*='paper-info']"
    ],
    "additionalInjectedCss": [
      ".side_list a, .title a, .tit, .item-title {-webkit-line-clamp:unset!important;height:unset!important;}",
      "details {height:unset!important;}",
      ".product-title {height:unset!important;-webkit-line-clamp:unset!important;}",
      ".plugin-product-comment-content {height:unset!important;-webkit-line-clamp:unset!important;}",
      "div.jdd-product-info-box {height:unset!important;}",
      "span.hotData-text { -webkit-line-clamp: unset !important; line-clamp: unset !important;}",
      "div.line-clamp-4 { -webkit-line-clamp: unset; max-height: unset;}",
      "[class*='titleTypography'] {-webkit-line-clamp: unset !important;}",
      ".div-text-line-three { -webkit-line-clamp: unset; max-height: unset;}",
      ".data-title { -webkit-line-clamp: unset!important; max-height: unset!important;}",
      ".paper-title, .search-result-abstract.folded, .list-group-item-mod h5 { -webkit-line-clamp: unset!important; max-height: unset!important;}",
      ".kb-advanced-heading-link, .limited-text { -webkit-line-clamp: unset!important; max-height: unset!important;}",
      ".entry-card-title, .entry-card-snippet { -webkit-line-clamp: unset!important; max-height: unset!important;}",
      "span.line-clamp-2 { -webkit-line-clamp: unset!important; max-height: unset!important;}",
      ".css-1yo0yr8 {-webkit-line-clamp: unset!important; max-height: unset!important;}",
      "[class*='line-clamp-'], [class*='line-clamp-'] font {white-space:unset!important;-webkit-line-clamp: unset!important; max-height: unset!important;}",
      ".product-card__brand-wrap {white-space:unset;}",
      ".card-recommend-oneImg article h4 {max-height:unset;-webkit-line-clamp:unset;}",
      ".description__4cb8a {max-height:unset;-webkit-line-clamp:unset;}",
      ".link-container {height:unset!important;-webkit-line-clamp:unset!important;}",
      ".plugin-desc {max-height:unset;-webkit-line-clamp:unset;}",
      "[style*='max-height'] {max-height:unset!important;}",
      "[data-hero-proof] .hero-proof-stage, [data-hero-proof] .hero-proof-panel:not([hidden]) {height:auto!important;display:grid!important;}[data-hero-proof] .hero-proof-panel,[data-hero-proof] .hero-proof-layer,[data-hero-proof] .hero-proof-canvas{position:relative!important;grid-area:1/1!important;}[data-hero-proof] .hero-proof-canvas>article{height:auto!important;min-height:var(--proof-card-h);}[data-hero-proof] .proof-polish footer{flex-wrap:wrap!important;}",
      ".why-pm-lines > li > .imt-target {grid-column:2;}"
    ]
  },
  {
    "id": "v1-other-chatapps",
    "matches": [
      "*://app.salesmartly.com/*"
    ],
    "selectors": [
      ".chat__inbox_item_text_ordinary",
      ".ivu-tooltip [title]",
      ".text-message__text"
    ],
    "additionalInjectedCss": [
      "._ss_2FLBr4_u {height:unset!important;}"
    ]
  },
  {
    "id": "v1-luogu",
    "matches": [
      "*://www.luogu.com.cn/*"
    ],
    "additionalExcludeSelectors": [
      ".problem-block-actions"
    ]
  },
  {
    "id": "v1-atcoder",
    "matches": [
      "*://atcoder.jp/*"
    ],
    "additionalExcludeSelectors": [
      ".navbar-right > li > a:has(.glyphicon-cog)"
    ],
    "additionalStayOriginalSelectors": [
      "#task-statement var"
    ]
  },
  {
    "id": "v1-qt-docs",
    "matches": [
      "*://doc.qt.io/*"
    ],
    "additionalStayOriginalSelectors": [
      "article p i[translate=no]"
    ]
  },
  {
    "id": "v1-dynamic-repets",
    "matches": [
      "*://khovar.tj/*"
    ],
    "additionalExcludeSelectors": [
      ".slide_container [style*='position: absolute']"
    ]
  },
  {
    "id": "v1-floatsites",
    "matches": [
      "*://docs.stripe.com/*"
    ],
    "additionalInjectedCss": [
      ".imt-target {display: inline !important;}"
    ]
  },
  {
    "id": "v1-presitecolumn",
    "matches": [
      "*://man7.org/*"
    ],
    "isTransformPreTagNewLine": true,
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-formatpresites",
    "matches": [
      "*://macro.com/*",
      "*://silverbullet.md/*",
      "*://m.munpia.com/*",
      "*://followin.io/*",
      "*://jobs.gem.com/*"
    ],
    "likePreSelectors": [
      "[data-block-type=md] [style^=scrollbar-gutter]",
      "#sb-main",
      ".content article",
      "#article-content .whitespace-pre-wrap",
      "[class^='jobPostingContent-'] [class^='typography-']"
    ],
    "isTransformPreTagNewLine": true,
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-txt",
    "matches": [
      "*://*/*.txt",
      "file://*/*.txt"
    ],
    "selectorMatches": [
      "body > pre:only-child",
      ".transcripts > pre"
    ],
    "additionalExcludeSelectors": [
      ".api-code",
      "pre.highlight.def"
    ],
    "additionalMutationExcludeSelectors": [
      "body > pre:only-child",
      ".transcripts > pre"
    ],
    "isTransformPreTagNewLine": true,
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-overflow-sites",
    "matches": [
      "*://www.highfrequencyelectronics.com/*",
      "*://www.uzh.ch/*",
      "*://www-mail.icloud-sandbox.com/*",
      "*://*.cpaaustralia.com.*/*",
      "*://www.8du8.net/*",
      "*://ieltscat.xdf.*/*",
      "*://moddota.com/*",
      "*://www.nogizaka46.com/*"
    ],
    "additionalInjectedCss": [
      "#main-content {overflow:unset;}",
      ".TextImage--inner {overflow:auto !important;}",
      "body {overflow-y:scroll!important;}",
      "li.expanded > div { overflow:scroll; }",
      ".book_list ul li { height: unset !important; overflow: visible !important; }",
      "#tabs-content-wrap {overflow:scroll;}",
      ".ReactVirtualized__Grid__innerScrollContainer {overflow:scroll!important;}",
      ".b--wrap {overflow:scroll!important;}"
    ]
  },
  {
    "id": "v1-mailsites",
    "matches": [
      "*://mail.126.com/*"
    ],
    "additionalExcludeSelectors": [
      ".mail-list-time",
      ".mail-list-frome"
    ],
    "additionalInjectedCss": [
      ".mail-list-frome {display:none;}"
    ]
  },
  {
    "id": "v1-presites",
    "matches": [
      "*://mail.163.com/*",
      "*://mail.jabber.org/*",
      "*://mailarchive.ietf.org/*",
      "*://antirez.com/*",
      "*://patchwork.kernel.org/*",
      "*://lists.apache.org/*",
      "*://manned.org/*",
      "*://bugs.webkit.org/*",
      "*://bugzilla.mozilla.org/*",
      "*://scriptbin.works/*",
      "*://bugs.gentoo.org/*",
      "*://lwn.net/Articles/*",
      "*://docs.haproxy.org/*",
      "*://*.freebsd.org/*",
      "*://www.oreilly.com/openbook/opensources/book/*",
      "*://gamefaqs.gamespot.com/*",
      "*://bugs.java.com/bugdatabase/view_bug.do*",
      "*://rachelsenglish.com/*",
      "*://privatter.net/*",
      "*://www.asuswrt-merlin.net/*",
      "*://tic80.com/*",
      "*://www.impo.*/*",
      "*://sotf-mods.com/*",
      "*://www.bls.gov/*",
      "*://www.sreality.cz/*",
      "*://alar.95chat.cloud/*",
      "*://novel.prcm.jp/*",
      "*://im.jinritemai.com/*",
      "*://lftp.yar.ru/*",
      "*://*.mercadolibre.com/*",
      "*://corpus-texmex.irisa.*/*",
      "*://www.imageen.com/*",
      "*://seller-id.tokopedia.com/*",
      "*://tortoisegit.org/*",
      "*://man.uex.se/*",
      "*://www.dove.com/*",
      "*://phrack.org/*",
      "*://m.munpia.com/*",
      "*://archive.cardbox.moe/*",
      "https://mods.factorio.com/mod/*/changelog"
    ],
    "selectorMatches": [
      "pre.changelog"
    ],
    "isTransformPreTagNewLine": true,
    "excludeTagsRemove": [
      "PRE"
    ]
  },
  {
    "id": "v1-precodesites",
    "matches": [
      "*://taylor.town/*",
      "*://www.flatpanelshd.com/*",
      "*://www.rarlab.com/*",
      "*://bugs.mysql.com/*",
      "*://crushon.ai/*"
    ],
    "likePreSelectors": [
      "CODE"
    ],
    "isTransformPreTagNewLine": true,
    "excludeTagsRemove": [
      "PRE"
    ],
    "stayOriginalTagsRemove": [
      "CODE"
    ]
  },
  {
    "id": "v1-othermathsites",
    "matches": [
      "<all_urls>"
    ],
    "selectorMatches": [
      "math",
      "mjx-container",
      "[class*='MathJax']",
      "[class*='math-']"
    ],
    "additionalExcludeSelectors": [
      ".dcg-mathitem"
    ],
    "stayOriginalSelectors": [
      "math",
      "mjx-container",
      "[class*='MathJax']",
      ".katex",
      ".mwe-math-element",
      ".ltx_Math"
    ],
    "extraInlineSelectors": [
      "math",
      "mjx-container",
      "[class*='MathJax']",
      ".katex",
      ".mwe-math-element",
      ".ltx_Math"
    ]
  },
  {
    "id": "v1-fix-header",
    "matches": [
      "*://societyforpsychotherapy.org/*",
      "*://cbtm.manifestlao.com/*",
      "*://notefolio.net/*",
      "*://finance.sina.*/*",
      "*://andymatuschak.org/*"
    ],
    "additionalExcludeSelectors": [
      ".site-header",
      ".main-navbar"
    ],
    "additionalExtraBlockSelectors": [
      ".btn"
    ],
    "additionalInjectedCss": [
      "[class*='line-clamp-'] {-webkit-line-clamp: unset!important; max-height: unset!important;}",
      ".top-bar {overflow:hidden;}",
      ".PageContainer * {height:unset!important;}"
    ]
  },
  {
    "id": "v1-notranslate",
    "matches": [
      "*://prepful.ai/*",
      "*://playit.gg/*",
      "*://*.tiktok.com/*",
      "*://altis.world/*",
      "*://*.newthingsunderthesun.com/*",
      "*://*.gumroad.com/*",
      "*://edstem.org/*",
      "*://actions.tldrnewsletter.com/*",
      "*://community.linkingyourthinking.com/*",
      "*://winaero.com/*",
      "*://community.afforai.com/*",
      "*://www.perplexity.ai/*",
      "*://hdsr.mitpress.mit.edu/*",
      "*://rent.men/*",
      "*://*.rwth-aachen.*/*",
      "*://www.backcountry.com/*",
      "*://intranet.alxswe.com/*",
      "*://www.steepandcheap.com/*",
      "*://whoer.is/*",
      "*://community.seniorswc.com/*",
      "*://www.skool.com/*",
      "*://sfget.jp/*",
      "*://talentcentral.eu.shl.com/*",
      "*://www.crd.york.ac.*/*",
      "*://www.campo.fau.de/*",
      "*://s.hoothin.com/*",
      "*://feedback.featurebase.app/*",
      "*://typefully.com/*",
      "*://*.affine.*/*",
      "*://*.shopify.com/*",
      "*://*.marscode.com/*",
      "*://nexus.evenant.com/*",
      "*://portal.achieve3000.net/*",
      "*://triumph-cubic.com/*",
      "*://ieeeforms.wufoo.com/*",
      "*://www.midjourney.com/*",
      "*://fifakitcreator.com/*",
      "*://app.voxy.com/*",
      "*://www.zome.*/*",
      "*://electrical-engineering-portal.com/*",
      "*://www.surveymonkey.com/*",
      "*://www.rawpixel.com/*",
      "*://mail.cstnet.cn/*",
      "*://mail.nudt.edu.cn/*",
      "*://lkml.org/*",
      "*://mail.qq.com/*",
      "*://kalimat.anghami.com/*",
      "*://changewindows.org/*",
      "*://scispace.com/*",
      "*://ww2.mathworks.cn/*",
      "*://paragon-eu.amazon.com/*",
      "*://academy.openai.com/*",
      "*://www.cambodia.drivexam.com/*"
    ],
    "excludeMatches": [
      "*://eproofing.springer.com/*/journals/*"
    ],
    "selectorMatches": [
      "html[translate=no]",
      "html[translate='no' i]",
      "html.notranslate",
      "body[translate=no]",
      "body[translate='no' i]",
      "body[class=notranslate]",
      "body[class^='notranslate']",
      "#app[translate=no]",
      "#app.notranslate",
      "#root[translate=no]",
      "#root.notranslate",
      "#__next[translate='no' i]",
      "#__next.notranslate",
      ".notranslate.chrome",
      "body.notranslate.rtb-desktop",
      "#mainWrapper[translate=no]",
      "body.notranslate"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-apnews",
    "matches": [
      "*://apnews.com/*"
    ],
    "urlChangeDelay": 2000
  },
  {
    "id": "v1-deepseek",
    "matches": [
      "*://chat.deepseek.com/*"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-openaiaccount",
    "matches": [
      "https://platform.openai.com/account/api-keys*"
    ],
    "urlChangeDelay": 1500
  },
  {
    "id": "v1-lawhub",
    "matches": [
      "https://lawhub.lsac.org/question/*"
    ],
    "globalAttributes": {
      "#stimulus": {
        "translate": "off",
        "class": "stimulus"
      },
      "#stem": {
        "translate": "off",
        "class": "stem"
      }
    }
  },
  {
    "id": "v1-elektrotechnik",
    "matches": [
      "https://www.elektrotechnik.rwth-aachen.de/*"
    ],
    "globalAttributes": {
      "[class='notranslate']": {
        "class": ""
      }
    }
  },
  {
    "id": "v1-inciteful",
    "matches": [
      "*://inciteful.xyz/*"
    ],
    "excludeTagsRemove": [
      "BUTTON"
    ]
  },
  {
    "id": "v1-chat.zalo",
    "matches": [
      "*://chat.zalo.me/*"
    ],
    "excludeSelectorsRemove": [
      ".notranslate"
    ]
  },
  {
    "id": "v1-etymonline",
    "matches": [
      "*://www.etymonline.com/*"
    ],
    "globalAttributes": {
      ".crossreference.notranslate": {
        "class": "crossreference"
      },
      ".foreign.notranslate": {
        "class": "foreign"
      }
    }
  },
  {
    "id": "v1-boringreport",
    "matches": [
      "*://www.boringreport.org/*"
    ],
    "excludeTagsRemove": [
      "BUTTON"
    ]
  },
  {
    "id": "v1-typeset.io",
    "matches": [
      "*://typeset.io/*"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-mocharymethod.com",
    "matches": [
      "*://beta.mocharymethod.com/*"
    ],
    "excludeSelectorsRemove": [
      "h4 br"
    ]
  },
  {
    "id": "v1-readthedocs",
    "matches": [
      "*://*.readthedocs.*/*"
    ],
    "excludeSelectorsRemove": [
      ".notranslate"
    ]
  },
  {
    "id": "v1-surveymyopinion.researchnow",
    "matches": [
      "*://surveymyopinion.researchnow.com/*"
    ],
    "globalAttributes": {
      "option": {
        "label": ""
      }
    }
  },
  {
    "id": "v1-new.rayyan.ai",
    "matches": [
      "*://new.rayyan.ai/*"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-turboscribe",
    "matches": [
      "*://turboscribe.ai/*"
    ],
    "excludeSelectorsRemove": [
      ".notranslate",
      "[translate='no']"
    ]
  },
  {
    "id": "v1-migflash",
    "matches": [
      "*://migflash.com/*"
    ],
    "excludeSelectorsRemove": [
      "h1 br"
    ]
  }
] as const satisfies readonly Rule[];

import type { SubtitleNetworkFormat } from "../../../shared/subtitle-types";
import type { SubtitleAdapter, SubtitleMountConfig } from "./adapters";

export interface PortedSubtitleSpec {
  readonly id: string;
  readonly hosts: readonly string[];
  readonly hostPattern?: string;
  readonly pathPattern?: string;
  readonly urlPattern?: string;
  readonly format?: SubtitleNetworkFormat;
  readonly mount?: SubtitleMountConfig;
}

export interface PortedAdapterFactoryOptions {
  path?: RegExp;
  hostPattern?: RegExp;
  experimental?: boolean;
  mountConfig?: SubtitleMountConfig;
}

export type PortedAdapterFactory = (
  id: string,
  hosts: readonly string[],
  urlPattern: string,
  format: SubtitleNetworkFormat,
  options?: PortedAdapterFactoryOptions,
) => SubtitleAdapter;

const DEFAULT_VTT_SRT_PATTERN =
  "(?:\\.(?:vtt|srt|webvtt)(?:$|[?#])|subtitle|caption|texttrack)";
const DEFAULT_TTML_PATTERN =
  "(?:\\.ttml(?:$|[?#])|\\.dfxp(?:$|[?#])|timedtext|subtitle)";

/** Compact ported video subtitle adapter table (wired before generic-track). */
export const PORTED_SUBTITLE_SPECS: readonly PortedSubtitleSpec[] = [
  {
    "id": "common-vtt",
    "hosts": [
      "gdc-search.github.io",
      "www.epicweb.dev",
      "www.aihero.dev",
      "www.codewithantonio.com",
      "academy.dair.ai",
      "cloudnestra.com",
      "maven.com",
      "www.peacocktv.com",
      "www.lookmovie2.to"
    ],
    "urlPattern": "\\.vtt",
    "format": "webvtt"
  },
  {
    "id": "zoom-asu",
    "hosts": [
      "zoom.us"
    ],
    "pathPattern": "^/rec(?:/|$)",
    "urlPattern": "rec/play/vtt",
    "mount": {
      "containerSelector": ".video-js",
      "controlBarSelector": ".vjs-extend-control",
      "insertBeforeSelector": ".vjs-captions-control"
    }
  },
  {
    "id": "cbc-gem-text-track",
    "hosts": [
      "gem.cbc.ca"
    ],
    "mount": {
      "videoSelector": "video"
    }
  },
  {
    "id": "tv.apple",
    "hosts": [
      "tv.apple.com"
    ],
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".video-player__video-container",
      "controlBarSelector": ".video-player__controls"
    }
  },
  {
    "id": "angel",
    "hosts": [
      "www.angel.com"
    ],
    "urlPattern": "/subtitles/.*\\.vtt",
    "mount": {
      "containerSelector": "#bitmovin-player",
      "controlBarSelector": ".bmpui-ui-container.bmpui-controlbar-bottom > .bmpui-container-wrapper",
      "insertBeforeSelector": ".bmpui-ui-communityviewtogglebutton"
    }
  },
  {
    "id": "reuters",
    "hosts": [
      "www.reuters.com"
    ],
    "urlPattern": "/v3/caption/",
    "mount": {
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "youtubeeducation",
    "hosts": [
      "www.youtubeeducation.com"
    ],
    "pathPattern": "^/embed",
    "urlPattern": "(/api/timedtext)",
    "mount": {
      "videoSelector": ".html5-video-player video",
      "containerSelector": ".html5-video-player"
    }
  },
  {
    "id": "youtube-subtitle",
    "hosts": [
      "www.youtube-nocookie.com"
    ],
    "urlPattern": "/api/timedtext",
    "mount": {
      "videoSelector": ".html5-video-player video",
      "containerSelector": ".html5-video-player",
      "controlBarSelector": ".ytp-chrome-controls",
      "insertBeforeSelector": ".ytp-right-controls"
    }
  },
  {
    "id": "substack",
    "hosts": [
      "substack.com",
      "newsletter.rootsofprogress.org",
      "www.lennysnewsletter.com"
    ],
    "urlPattern": "transcription\\.json(?:$|[?#])",
    "mount": {
      "videoSelector": "div.video-player.video-player-with-background > video",
      "containerSelector": "div.video-player.video-player-with-background"
    }
  },
  {
    "id": "sydeny",
    "hosts": [
      "sydney.instructuremedia.com"
    ],
    "urlPattern": "caption_files",
    "mount": {
      "containerSelector": "[data-media-provider]"
    }
  },
  {
    "id": "artstationlearning",
    "hosts": [
      "www.artstation.com"
    ],
    "pathPattern": "^/learning/courses(?:/|$)",
    "urlPattern": "/subtitles/.*\\.(vtt|webvtt)$",
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".video-js",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-playback-rate"
    }
  },
  {
    "id": "netflav.player",
    "hosts": [
      "netflavns1.com",
      "embedrise.com"
    ],
    "mount": {
      "videoSelector": "#vplayer video",
      "containerSelector": "#vplayer",
      "controlBarSelector": "#vplayer .jw-button-container",
      "insertBeforeSelector": "#vplayer .jw-button-container .jw-icon-cc"
    }
  },
  {
    "id": "economist",
    "hosts": [
      "www.economist.com"
    ],
    "urlPattern": "\\.vtt",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-playback-rate"
    }
  },
  {
    "id": "kelbyone",
    "hosts": [
      "members.kelbyone.com"
    ],
    "urlPattern": ".*\\.srt",
    "mount": {
      "containerSelector": ".jw-wrapper.jw-reset",
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "bloomberg",
    "hosts": [
      "www.bloomberg.com"
    ],
    "urlPattern": "vtt$",
    "mount": {
      "videoSelector": ".vjs-tech",
      "containerSelector": ".video-js",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-playback-rate"
    }
  },
  {
    "id": "baidupanvideo",
    "hosts": [
      "pan.baidu.com"
    ],
    "mount": {
      "videoSelector": ".vjs-tech",
      "containerSelector": ".vp-video__player"
    }
  },
  {
    "id": "tiktok",
    "hosts": [
      "www.tiktok.com"
    ],
    "urlPattern": "(?:\\.(?:vtt|webvtt)(?:$|[?#])|/(?:caption|captions|subtitle|subtitles|webvtt)(?:/|$|[?#])|[?&](?:caption|subtitle|webvtt)=|webvtt)",
    "mount": {
      "videoSelector": "video"
    }
  },
  {
    "id": "wsj",
    "hosts": [
      "www.wsj.com",
      "cn.wsj.com"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".video-controls",
      "insertBeforeSelector": ".video-cc.f-r"
    }
  },
  {
    "id": "loom",
    "hosts": [
      "www.loom.com"
    ],
    "mount": {
      "videoSelector": "#LoomShakaVideoPlayer",
      "containerSelector": ".VideoLayersContainer",
      "controlBarSelector": ".css-v8a27j",
      "insertBeforeSelector": ".css-v8a27j .css-utvy5"
    }
  },
  {
    "id": "cnn",
    "hosts": [
      "cnn.com"
    ],
    "urlPattern": "/global/(.*)/t/.*\\.vtt$",
    "mount": {
      "containerSelector": "#overlay-root",
      "controlBarSelector": "[class='sc-irCjQH eHfgKW']",
      "insertBeforeSelector": "[data-testid=\"player-ux-track-selector-button\"]"
    }
  },
  {
    "id": "iview",
    "hosts": [
      "iview.abc.net.au"
    ],
    "mount": {
      "videoSelector": "video[data-component=\"MediaPlayerElement\"]",
      "containerSelector": "[data-component=\"MediaPlayerContainer\"]",
      "controlBarSelector": "[data-component=\"MediaPlayerContainer\"] [aria-label=\"Media Display Controls\"]",
      "insertBeforeSelector": "[data-component=\"MediaPlayerContainer\"] [aria-label=\"Closed Captions\"]"
    }
  },
  {
    "id": "marketsurge",
    "hosts": [
      "marketsurge.investors.com"
    ],
    "urlPattern": ".*\\.srt",
    "mount": {
      "containerSelector": ".jwplayer",
      "controlBarSelector": ".jw-reset.jw-button-container",
      "insertBeforeSelector": ".jw-settings-submenu-button"
    }
  },
  {
    "id": "nmaart",
    "hosts": [
      "www.nma.art"
    ],
    "urlPattern": "/texttrack/.*\\.(vtt|webvtt)",
    "mount": {
      "containerSelector": "video-js[id^='vjs_video']",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-playback-rate"
    }
  },
  {
    "id": "investors",
    "hosts": [
      "www.investors.com"
    ],
    "urlPattern": ".*\\.srt",
    "mount": {
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "abc.net",
    "hosts": [
      "www.abc.net.au"
    ],
    "urlPattern": ".*\\.vtt",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "patreon",
    "hosts": [
      "www.patreon.com"
    ],
    "urlPattern": ".*\\.vtt",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".sc-m5ts00-1.ejfyrG > div:last-child",
      "insertBeforeSelector": ".sc-m5ts00-1.ejfyrG > div:last-child > button"
    }
  },
  {
    "id": "thaipbs",
    "hosts": [
      "players.brightcove.net"
    ],
    "hostPattern": "^www\\.thaipbs\\..+$",
    "urlPattern": ".*\\.vtt.*",
    "mount": {
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "div.vjs-subs-caps-button"
    }
  },
  {
    "id": "matlabacademy",
    "hosts": [
      "matlabacademy.mathworks.com"
    ],
    "urlPattern": ".*\\.vtt",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "div.vjs-subs-caps-button"
    }
  },
  {
    "id": "zenva",
    "hosts": [
      "academy.zenva.com"
    ],
    "urlPattern": "\\.vtt$",
    "mount": {
      "containerSelector": ".video-js",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-playback-rate"
    }
  },
  {
    "id": "lowstresshandling",
    "hosts": [
      "university.lowstresshandling.com"
    ],
    "urlPattern": "\\.vtt$",
    "mount": {
      "containerSelector": "div[data-vjs-player]",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "div.vjs-subs-caps-button"
    }
  },
  {
    "id": "apple",
    "hosts": [
      "developer.apple.com"
    ],
    "urlPattern": "\\.(vtt|webvtt)",
    "format": "webvtt"
  },
  {
    "id": "nebula",
    "hosts": [
      "nebula.tv"
    ],
    "urlPattern": "\\.vtt$",
    "format": "webvtt",
    "mount": {
      "containerSelector": "#video-player",
      "controlBarSelector": ".icon-spacing.css-4yh7a0",
      "insertBeforeSelector": "[aria-label=Subtitles]"
    }
  },
  {
    "id": "fawesome",
    "hosts": [
      "fawesome.tv"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".video-controls > .options.right",
      "insertBeforeSelector": ".cc-on-off"
    }
  },
  {
    "id": "frontendmasters",
    "hosts": [
      "frontendmasters.com"
    ],
    "urlPattern": ".vtt$",
    "format": "webvtt",
    "mount": {
      "videoSelector": ".PromoPlayer video",
      "controlBarSelector": ".vjs-control-bar"
    }
  },
  {
    "id": "udacity",
    "hosts": [
      "udacity.com"
    ],
    "urlPattern": ".vtt$",
    "format": "webvtt"
  },
  {
    "id": "skillshare",
    "hosts": [
      "www.skillshare.com"
    ],
    "urlPattern": "\\.vtt\\?",
    "mount": {
      "containerSelector": "div[id^='vjs_video']",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-volume-panel"
    }
  },
  {
    "id": "tubitv",
    "hosts": [
      "tubitv.com"
    ],
    "urlPattern": "\\.srt(?:$|[?#])",
    "mount": {
      "containerSelector": "div[data-id=\"hls\"]",
      "controlBarSelector": ".T8nOy",
      "insertBeforeSelector": "#languageArea"
    }
  },
  {
    "id": "iaabcfoundation",
    "hosts": [
      "learning.iaabcfoundation.org"
    ],
    "urlPattern": "\\.srt$",
    "mount": {
      "controlBarSelector": ".jw-controlbar-right-group"
    }
  },
  {
    "id": "domestika",
    "hosts": [
      "www.domestika.org"
    ],
    "urlPattern": ".*subtitles.*\\.vtt",
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".controlBar-wrapper .right-wrapper",
      "insertBeforeSelector": ".vjs-volume-panel"
    }
  },
  {
    "id": "svtplay",
    "hosts": [
      "www.svtplay.se"
    ],
    "urlPattern": ".*\\.vtt",
    "mount": {
      "videoSelector": "video",
      "containerSelector": "[data-rt=\"video-player-container\"]",
      "controlBarSelector": "[class^='_ui-container__right']",
      "insertBeforeSelector": "[data-testid=\"volume-control\"]"
    }
  },
  {
    "id": "unity-learn",
    "hosts": [
      "learn.unity.com"
    ],
    "urlPattern": "\\.(?:vtt|srt)$",
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "div.vjs-subs-caps-button, div.vjs-subtitles-button"
    }
  },
  {
    "id": "video-barrons",
    "hosts": [
      "video-api.wsj.com"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": "#video-controls-videoplayer",
      "insertBeforeSelector": "#video-cc-videoplayer"
    }
  },
  {
    "id": "mindvalley",
    "hosts": [
      "home.mindvalley.com"
    ],
    "urlPattern": "\\.webvtt$",
    "mount": {
      "videoSelector": "div[id^='mv-video-item-'] > video",
      "containerSelector": ".mv-video-item",
      "controlBarSelector": "[data-testid=\"video-section\"]  .vjs-control-bar",
      "insertBeforeSelector": "[data-testid=\"video-section\"] .vjs-volume-panel"
    }
  },
  {
    "id": "viki",
    "hosts": [
      "www.viki.com"
    ],
    "urlPattern": "auth_subtitles.*\\.vtt",
    "mount": {
      "containerSelector": "[data-testid=\"vmplayer\"]",
      "controlBarSelector": ".vmp-right-control",
      "insertBeforeSelector": ".vmp-right-control .vmp-player-settings"
    }
  },
  {
    "id": "masterclass",
    "hosts": [
      "www.masterclass.com",
      "learn.microsoft.com"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".mc-video__controls"
    }
  },
  {
    "id": "slideslive",
    "hosts": [
      "slideslive.com"
    ],
    "mount": {
      "videoSelector": ".slp__video video",
      "containerSelector": ".slp__video",
      "controlBarSelector": ".slp__videoControls__right",
      "insertBeforeSelector": ".slp__videoControls__right > button.slp__button--playerSettings"
    }
  },
  {
    "id": "viu",
    "hosts": [
      "www.viu.com"
    ],
    "urlPattern": "https?://(?:[^/]+\\.cloudfront\\.net/(?:[^?#]*\\.(?:vtt|srt|ttml|dfxp)(?:$|[?#])|(?:[^?#]*/)?subtitle)|ott-resources\\.viu\\.com/[^?#]*(?:\\.(?:vtt|srt|ttml|dfxp)(?:$|[?#])|subtitle))",
    "mount": {
      "containerSelector": ".bmpui-ui-viu-subtitle-overlay",
      "controlBarSelector": ".bmpui-ui-container.bmpui-ui-viu-subtitle > .bmpui-container-wrapper"
    }
  },
  {
    "id": "kanopy",
    "hosts": [
      "kanopy.com"
    ],
    "urlPattern": ".*captioncache/webvtt.*",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-caption-control"
    }
  },
  {
    "id": "iflix",
    "hosts": [
      "www.iflix.com",
      "wetv.vip"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "containerSelector": "#player-wrapper",
      "controlBarSelector": "[data-role=\"wetv-ctrlbar-right\"]",
      "insertBeforeSelector": "[data-role=\"wetv-player-definition\"]"
    }
  },
  {
    "id": "imdb",
    "hosts": [
      "www.imdb.com",
      "m.imdb.com"
    ],
    "urlPattern": "\\.srt$",
    "mount": {
      "containerSelector": "#imdbnext-vp-jw-single",
      "controlBarSelector": ".jw-reset.jw-button-container",
      "insertBeforeSelector": "[button=\"ttt-button\"]"
    }
  },
  {
    "id": "itv",
    "hosts": [
      "itv.com"
    ],
    "urlPattern": ".vtt$",
    "mount": {
      "videoSelector": "[data-testid=video-wrapper] video",
      "containerSelector": "[data-testid=vod-player]",
      "controlBarSelector": ".fe-mrphs__controlsWrapperBottom .fe-mrphs__controls > div:last-child",
      "insertBeforeSelector": ".fe-mrphs__subtitlesButton"
    }
  },
  {
    "id": "egghead",
    "hosts": [
      "egghead.io"
    ],
    "mount": {
      "containerSelector": ".cueplayer-react-video",
      "controlBarSelector": ".cueplayer-react-control-bar-right-part",
      "insertBeforeSelector": ".cueplayer-react-closed-caption"
    }
  },
  {
    "id": "whop",
    "hosts": [
      "courses.apps.whop.com"
    ],
    "mount": {
      "containerSelector": "mux-player"
    }
  },
  {
    "id": "servicenow",
    "hosts": [
      "www.servicenow.com"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "videoSelector": ".vjs-tech",
      "containerSelector": ".video-js",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-subs-caps-button"
    }
  },
  {
    "id": "foxnews-video",
    "hosts": [
      "static.foxnews.com"
    ],
    "pathPattern": "^/static/orion/html/video/iframe/vod\\.html",
    "urlPattern": "media/v1/text/vtt/.*/text\\.vtt(?:$|[?#])",
    "mount": {
      "controlBarSelector": ".amp-controls",
      "insertBeforeSelector": ".amp-settings"
    }
  },
  {
    "id": "quark",
    "hosts": [],
    "hostPattern": "^pan\\.quark\\..+$",
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": "[class^=\"Toolbar--foot-toolba-box\"]"
    }
  },
  {
    "id": "kika",
    "hosts": [
      "www.kika.de"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".ardplayer-button-big .ardplayer-addons-container",
      "insertBeforeSelector": ".ardplayer-button-big .ardplayer-icon-sharing"
    }
  },
  {
    "id": "ocrtraining",
    "hosts": [
      "ocrtraining.cit.nih.gov",
      "videocast.nih.gov"
    ],
    "urlPattern": "\\.srt$"
  },
  {
    "id": "espn",
    "hosts": [
      "espn.com"
    ],
    "urlPattern": "\\.vtt$",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-captions-button"
    }
  },
  {
    "id": "anthropic-course",
    "hosts": [
      "anthropic.skilljar.com"
    ],
    "urlPattern": "^(?!.*sprite\\.vtt$).*\\.(?:vtt|srt)(?:$|[?#])",
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".jw-wrapper",
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "fmoviesz",
    "hosts": [
      "fmovies24.to",
      "fmovies.co",
      "c8365730d4.nl",
      "kerapoxy.cc",
      "vid41c.site",
      "mcloud.vvid30c.site",
      "netusa.xyz",
      "cdnstreame.net",
      "videostr.net",
      "streameeeeee.site"
    ],
    "hostPattern": "^kerolaunochan\\..+$",
    "urlPattern": "^(?!.*sprite\\.vtt$).*\\.(vtt|srt)$",
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".jw-wrapper",
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "osmosis",
    "hosts": [
      "osmosis.org"
    ],
    "urlPattern": "\\.vtt(?:$|[?#])",
    "mount": {
      "containerSelector": "#video-player-container",
      "controlBarSelector": "#video-player-container > div > div:nth-child(3) > div > div:nth-child(2) > div:nth-child(2)",
      "insertBeforeSelector": "#video-player-container > div > div:nth-child(3) > div > div:nth-child(2) > div:nth-child(2) > div:nth-child(2)"
    }
  },
  {
    "id": "pbs",
    "hosts": [
      "pbs.org"
    ],
    "urlPattern": ".*captions.*\\.vtt$",
    "mount": {
      "containerSelector": ".page-wrap .video-js",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "div.vjs-subs-caps-button"
    }
  },
  {
    "id": "internetfundamentals",
    "hosts": [
      "internetfundamentals.com"
    ],
    "urlPattern": "\\.vtt$",
    "mount": {
      "containerSelector": "#vjs_video_3",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "div.vjs-resolutions"
    }
  },
  {
    "id": "mgtv",
    "hosts": [
      "w.mgtv.com"
    ],
    "urlPattern": "^https://subtitle\\.hitv\\.com/c1/subtitle",
    "mount": {
      "containerSelector": ".container",
      "controlBarSelector": "mango-control-wrap-right",
      "insertBeforeSelector": "mango-subtitle-bar"
    }
  },
  {
    "id": "smartpoly.teachable.com",
    "hosts": [
      "smartpoly.teachable.com"
    ],
    "urlPattern": ".*\\.(vtt|webvtt)",
    "format": "webvtt",
    "mount": {
      "videoSelector": ".vjs-tech",
      "containerSelector": ".video-js",
      "controlBarSelector": ".styles_columns__S4HQf:last-child"
    }
  },
  {
    "id": "themotionmagic",
    "hosts": [
      "player.hotmart.com"
    ],
    "urlPattern": ".*\\.(vtt|webvtt)",
    "mount": {
      "videoSelector": ".vjs-tech",
      "containerSelector": ".video-js",
      "controlBarSelector": ".styles_columns__S4HQf:last-child"
    }
  },
  {
    "id": "movie-web",
    "hosts": [
      "movie-web.app",
      "movie-web-me.vercel.app",
      "vidbinge.com",
      "vidsrc.xyz"
    ],
    "urlPattern": ".*\\.(srt|vtt)",
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".popout-location div.h-screen.select-none",
      "controlBarSelector": ".hidden.justify-between .flex.items-center.space-x-3"
    }
  },
  {
    "id": "deeplearning",
    "hosts": [
      "learn.deeplearning.ai"
    ],
    "urlPattern": ".*\\.vtt",
    "mount": {
      "containerSelector": "[data-layout=\"video\"]",
      "controlBarSelector": ".vds-controls-group:last-child",
      "insertBeforeSelector": ".vds-caption-button"
    }
  },
  {
    "id": "weverse",
    "hosts": [
      "weverse.io"
    ],
    "urlPattern": ".*\\.vtt",
    "mount": {
      "containerSelector": ".pzp-pc__video",
      "controlBarSelector": ".pzp-pc__bottom-buttons-right",
      "insertBeforeSelector": "button.pzp-pc-subtitle-button"
    }
  },
  {
    "id": "docubay",
    "hosts": [
      "www.docubay.com"
    ],
    "urlPattern": "\\.vtt",
    "format": "webvtt",
    "mount": {
      "containerSelector": "#vjs_video_3",
      "controlBarSelector": "div.vjs-subs-caps-button"
    }
  },
  {
    "id": "hubspotvideo",
    "hosts": [
      "hubspotvideo.com"
    ],
    "urlPattern": "\\.vtt\\?.*",
    "format": "webvtt",
    "mount": {
      "containerSelector": "div.video-js",
      "controlBarSelector": "div.vjs-control-bar",
      "insertBeforeSelector": "div.vjs-captions-button"
    }
  },
  {
    "id": "quantinsti",
    "hosts": [
      "quantra.quantinsti.com"
    ],
    "urlPattern": ".*\\.vtt",
    "mount": {
      "containerSelector": "#vjs_video_3",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "div.vjs-subs-caps-button"
    }
  },
  {
    "id": "paramountplus",
    "hosts": [
      "paramountplus.com"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".top-menu-container"
    }
  },
  {
    "id": "plex.tv",
    "hosts": [
      "watch.plex.tv"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": "[class^='PlayerControls_bottomControls'] > div > div:last-child",
      "insertBeforeSelector": "[class^='PlayerControls_bottomControls'] > div > div:last-child > div:last-child"
    }
  },
  {
    "id": "pluto",
    "hosts": [
      "pluto.tv"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".endControls-0-2-85"
    }
  },
  {
    "id": "devepicgames",
    "hosts": [
      "dev.epicgames.com"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "containerSelector": "#vjs_video_3",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-menu-button.vjs-settings-menu"
    }
  },
  {
    "id": "hikaritv",
    "hosts": [
      "boosterx.stream"
    ],
    "urlPattern": "\\.srt$",
    "mount": {
      "containerSelector": ".jw-wrapper",
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "khflix",
    "hosts": [
      "khflix.com",
      "watch.globaltv.com"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".jw-wrapper",
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "donghuaworld",
    "hosts": [
      "dwserver.donghuaworld.com"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".jw-media",
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "lecturio",
    "hosts": [
      "app.lecturio.com"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "videoSelector": "video",
      "containerSelector": "#vjs_video_3",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "div.vjs-subs-caps-button"
    }
  },
  {
    "id": "ganjingworld",
    "hosts": [
      "www.ganjingworld.com"
    ],
    "urlPattern": "^(?!.*thumbnails).*\\.vtt$",
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".vidPlayerWrap .media-player",
      "controlBarSelector": "[class*='player_controlToolbar']"
    }
  },
  {
    "id": "fautv",
    "hosts": [
      "www.fau.tv"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "ported-vimeo",
    "hosts": [
      "training.leveleffect.com"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": "[class*='ControlBarButtonsAndMenus_module_collapsibleContent']",
      "insertBeforeSelector": "[data-volume-control-container=\"true\"]"
    }
  },
  {
    "id": "player.vimeo",
    "hosts": [
      "embed.vhx.tv",
      "www.physeo.com"
    ],
    "mount": {
      "videoSelector": "video",
      "containerSelector": ":is(.player:has(> .vp-player-ui-overlays .vp-captions),#player,.vp-video)",
      "controlBarSelector": "[data-control-bar=\"true\"] > div > div:nth-child(2) > div",
      "insertBeforeSelector": "[data-control-bar=\"true\"] > div > div:nth-child(2) > div div[class*=\"ControlBarButtonsAndMenus\"]"
    }
  },
  {
    "id": "laracasts.com",
    "hosts": [
      "laracasts.com"
    ],
    "mount": {
      "containerSelector": "mux-player"
    }
  },
  {
    "id": "start-dev",
    "hosts": [
      "start.dev"
    ],
    "mount": {
      "containerSelector": "mux-player"
    }
  },
  {
    "id": "tv.adobe",
    "hosts": [
      "tv.adobe.com"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".mpc-controls__container"
    }
  },
  {
    "id": "threejs-journey",
    "hosts": [
      "threejs-journey.com"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".js-controls .right",
      "insertBeforeSelector": ".js-subtitles"
    }
  },
  {
    "id": "comsol",
    "hosts": [
      "comsol.com"
    ],
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".w-video-wrapper"
    }
  },
  {
    "id": "jove",
    "hosts": [
      "jove.com"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".fp-controls"
    }
  },
  {
    "id": "shibaristudy-com",
    "hosts": [
      "shibaristudy.com"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": "video-player[data-test=\"player\"] video-controls",
      "insertBeforeSelector": "video-player[data-test=\"player\"] video-subtitles-button"
    }
  },
  {
    "id": "codewithchris",
    "hosts": [
      "learn.codewithchris.com",
      "rachelsenglishacademy.com",
      "www.unrealsenseiacademy.com",
      "www.comsol.com"
    ],
    "urlPattern": "/embed/captions/"
  },
  {
    "id": "panopto",
    "hosts": [
      "southampton.cloud.panopto.eu_no_subitle"
    ],
    "urlPattern": "DeliveryInfo.aspx",
    "mount": {
      "controlBarSelector": "#transportControls",
      "insertBeforeSelector": "#captionsButton"
    }
  },
  {
    "id": "ported-edx",
    "hosts": [
      "courses.mitxonline.mit.edu",
      "courses.learn.mit.edu",
      "learn.learn.nvidia.com"
    ],
    "urlPattern": "/transcript/translation/",
    "mount": {
      "containerSelector": ".tc-wrapper .video-player",
      "controlBarSelector": ".secondary-controls"
    }
  },
  {
    "id": "ardmediathek",
    "hosts": [],
    "hostPattern": "^www\\.ardmediathek\\..+$",
    "urlPattern": "subtitle/ebutt",
    "format": "ttml",
    "mount": {
      "containerSelector": "[data-initiator-name=\"player-container\"]",
      "controlBarSelector": ".ardplayer-footer .ardplayer-addons-container",
      "insertBeforeSelector": ".ardplayer-footer .ardplayer-button-sharing"
    }
  },
  {
    "id": "bbc-iplayer",
    "hosts": [],
    "hostPattern": "^www\\.bbc\\..+$",
    "pathPattern": "^/iplayer",
    "urlPattern": "iplayer/subtitles/.*.xml",
    "format": "ttml",
    "mount": {
      "containerSelector": "smp-toucan-player",
      "controlBarSelector": ".player__container"
    }
  },
  {
    "id": "bbc-emp",
    "hosts": [],
    "hostPattern": "^emp\\.bbc\\..+$",
    "pathPattern": "^/emp(?:/|$)",
    "urlPattern": "iplayer/subtitles",
    "mount": {
      "videoSelector": "video#p_v_player_0",
      "containerSelector": ".p_subtitlesContainer",
      "controlBarSelector": ".p_playerControlBarHolder"
    }
  },
  {
    "id": "bbc",
    "hosts": [],
    "hostPattern": "^(?!emp\\.bbc\\.)(?:.+\\.)?bbc\\..+$",
    "pathPattern": "^(?!/iplayer(?:/|$))",
    "urlPattern": "iplayer/subtitles/.*.xml",
    "format": "ttml"
  },
  {
    "id": "zdf.de",
    "hosts": [
      "www.zdf.de"
    ],
    "urlPattern": "(?:mtt/.*|assets\\.nexx\\.cloud/.+)\\.xml(?:$|[?#])",
    "format": "ttml",
    "mount": {
      "videoSelector": ".zdfplayer-video-container video",
      "containerSelector": "[class^='subtitle-container-']",
      "controlBarSelector": "[class^='right-controls-']",
      "insertBeforeSelector": ".button-settings"
    }
  },
  {
    "id": "piped.video",
    "hosts": [
      "piped.video"
    ],
    "urlPattern": "api/timedtext",
    "format": "ttml",
    "mount": {
      "containerSelector": ".shaka-video-container",
      "controlBarSelector": ".shaka-controls-button-panel",
      "insertBeforeSelector": ".shaka-mute-button"
    }
  },
  {
    "id": "mubi",
    "hosts": [
      "mubi.com",
      "mubi.de"
    ],
    "urlPattern": "(textstream_|viewing/secure_url)",
    "mount": {
      "containerSelector": ".video-player",
      "controlBarSelector": ".css-1k6yql2.e1b63bld4",
      "insertBeforeSelector": ".css-1ce7rqp.e7f2hfl0"
    }
  },
  {
    "id": "youku.tv",
    "hosts": [
      "www.youku.tv"
    ],
    "urlPattern": "\\.ass$",
    "mount": {
      "videoSelector": "#ykPlayer video",
      "containerSelector": "#ykPlayer",
      "controlBarSelector": ".kui-dashboard-dashboard-panel .kui-dashboard-rear-ctn",
      "insertBeforeSelector": ".kui-rate-control-0"
    }
  },
  {
    "id": "starz",
    "hosts": [
      "www.starz.com"
    ],
    "urlPattern": "\\.vtt$",
    "mount": {
      "controlBarSelector": "starz-player .button-group",
      "insertBeforeSelector": "starz-player .button-group .video-player-icon-md"
    }
  },
  {
    "id": "jointherealworld",
    "hosts": [
      "app.jointherealworld.com"
    ],
    "urlPattern": "text/en.vtt",
    "mount": {
      "containerSelector": ".aspect-video",
      "controlBarSelector": ".aspect-video section >:nth-child(2) >:nth-child(2)"
    }
  },
  {
    "id": "rtve",
    "hosts": [],
    "hostPattern": "^www\\.rtve\\..+$",
    "urlPattern": "\\.vtt$",
    "mount": {
      "containerSelector": ".theo-player-wrapper",
      "controlBarSelector": "[class='theo-secondary-color vjs-control-bar ']",
      "insertBeforeSelector": ".vjs-control-bar .vjs-icon-subtitles"
    }
  },
  {
    "id": "dmm",
    "hosts": [
      "tv.dmm.com"
    ],
    "urlPattern": "\\.vtt$",
    "mount": {
      "controlBarSelector": "#vodWrapper .relative.flex.justify-end.items-center",
      "insertBeforeSelector": "#vodWrapper .relative.flex.justify-end.items-center > div:first-child"
    }
  },
  {
    "id": "www.iq.com",
    "hosts": [
      "www.iq.com"
    ],
    "urlPattern": "\\.xml\\?",
    "mount": {
      "containerSelector": ".iqp-player-g.iqp-player.iqp-player-pc",
      "controlBarSelector": ".iqp-contrls-right"
    }
  },
  {
    "id": "iqiyi-mainland-vod",
    "hosts": [
      "www.iqiyi.com"
    ],
    "pathPattern": "^/v_",
    "urlPattern": "^(?:https:)?//meta\\.video\\.iqiyi\\.com/[^?#]+\\.xml(?:\\?[^#]*)?$",
    "mount": {
      "containerSelector": "#videoContent",
      "controlBarSelector": "#xplayerCover [class*=\"defaultController_playCtrl__\"] #right",
      "insertBeforeSelector": "#xplayerCover [class*=\"defaultController_playCtrl__\"] #right > div:first-child"
    }
  },
  {
    "id": "cbsnews",
    "hosts": [
      "www.cbsnews.com"
    ],
    "urlPattern": "\\_xml\\?",
    "mount": {
      "containerSelector": ".avia-container",
      "controlBarSelector": "slot-fb > .avia-control-group-right"
    }
  },
  {
    "id": "gaia",
    "hosts": [
      "www.gaia.com"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "containerSelector": "video-js",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "button.vjs-control.vjs-button.vjs-video-overlay-button"
    }
  },
  {
    "id": "medbridge",
    "hosts": [
      "www.medbridge.com"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "containerSelector": "#player-video",
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "urplay",
    "hosts": [
      "urplay.se"
    ],
    "urlPattern": "\\.vtt\\?",
    "format": "webvtt",
    "mount": {
      "containerSelector": ".jw-media",
      "controlBarSelector": ".jw-button-container"
    }
  },
  {
    "id": "medici",
    "hosts": [
      "www.medici.tv"
    ],
    "urlPattern": "\\.webvtt$",
    "mount": {
      "controlBarSelector": ".jw-button-container"
    }
  },
  {
    "id": "asu",
    "hosts": [
      "api.playposit.com"
    ],
    "urlPattern": "\\.vtt",
    "format": "webvtt",
    "mount": {
      "containerSelector": "#video-container",
      "controlBarSelector": "#extra-actions-wrapper"
    }
  },
  {
    "id": "gagaoolala-verticals",
    "hosts": [
      "www.gagaoolala.com"
    ],
    "pathPattern": "^/[^/]+/verticals/watch(?:/|$)",
    "urlPattern": "img\\.gagaoolala\\.com\\/media\\/[^/?#]+\\.vtt(?:$|[?#])",
    "mount": {
      "videoSelector": "#mvHero video",
      "containerSelector": "#mvHero .verticals-player-stage__sdk",
      "controlBarSelector": "#mvHero .verticals-player-controls__meta-row",
      "insertBeforeSelector": "#mvHero .verticals-player-controls__settings-trigger"
    }
  },
  {
    "id": "gagaoolala",
    "hosts": [
      "www.gagaoolala.com"
    ],
    "pathPattern": "^(?!/[^/]+/verticals/watch(?:/|$))",
    "urlPattern": "\\.vtt",
    "format": "webvtt",
    "mount": {
      "containerSelector": "#gl-id-video-container",
      "controlBarSelector": ".bmpui-ui-controlbar .bmpui-controlbar-bottom > div",
      "insertBeforeSelector": ".bmpui-ui-controlbar .bmpui-controlbar-bottom > div .bmpui-gl-ui-setting-subtitle"
    }
  },
  {
    "id": "curiositystream",
    "hosts": [
      "curiositystream.com"
    ],
    "urlPattern": "\\.vtt",
    "format": "webvtt",
    "mount": {
      "containerSelector": "[data-testid=\"video-player\"] > div",
      "controlBarSelector": ".vjs-control-bar > div > div > ul:last-of-type"
    }
  },
  {
    "id": "shangpaacademy",
    "hosts": [
      "shangpa-academy.mn.co"
    ],
    "urlPattern": "\\.vtt",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-control-bar > .vjs-subs-caps-button"
    }
  },
  {
    "id": "codewithandrea",
    "hosts": [],
    "hostPattern": "^customer-.+\\.cloudflarestream\\.com$",
    "urlPattern": "\\.vtt",
    "format": "webvtt",
    "mount": {
      "containerSelector": "body",
      "controlBarSelector": ".css-6mrf8j.css-1oxfqe2"
    }
  },
  {
    "id": "ucdavis",
    "hosts": [
      "aggievideo.canvas.ucdavis.edu"
    ],
    "urlPattern": "\\.vtt",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".playkit-bottom-bar .playkit-right-controls",
      "insertBeforeSelector": ".playkit-bottom-bar .playkit-right-controls .playkit-control-closed-captions"
    }
  },
  {
    "id": "f1tv",
    "hosts": [
      "f1tv.formula1.com"
    ],
    "urlPattern": "\\.webvtt$",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".bmpui-controlbar-bottom .bmpui-container-wrapper"
    }
  },
  {
    "id": "wwwformula1",
    "hosts": [
      "www.formula1.com"
    ],
    "urlPattern": "segment\\d+\\.vtt(?:$|[?#])",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".vjs-control-bar"
    }
  },
  {
    "id": "datacamp",
    "hosts": [
      "projector.datacamp.com"
    ],
    "urlPattern": "\\.vtt$",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "div.vjs-subs-caps-button"
    }
  },
  {
    "id": "coindesk",
    "hosts": [
      "www.coindesk.com"
    ],
    "urlPattern": "\\.vtt$"
  },
  {
    "id": "dr",
    "hosts": [
      "dr.dk"
    ],
    "urlPattern": "\\.vtt$",
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".drtv-player-controls__button-row",
      "insertBeforeSelector": ".drtv-player-button__subtitle"
    }
  },
  {
    "id": "nrk",
    "hosts": [
      "tv.nrk.no"
    ],
    "urlPattern": "\\.webvtt$",
    "format": "webvtt",
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": "#player-controls > div",
      "insertBeforeSelector": "button[type=\"settings-button\"]"
    }
  },
  {
    "id": "mediadelivery",
    "hosts": [
      "iframe.mediadelivery.net"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".plyr__controls",
      "insertBeforeSelector": "button[data-plyr='captions']"
    }
  },
  {
    "id": "aljazeera",
    "hosts": [
      "www.aljazeera.com"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".aj-cc-button"
    }
  },
  {
    "id": "arte",
    "hosts": [
      "www.arte.tv"
    ],
    "urlPattern": "/[^/?#]+_st_[^/?#]+\\.vtt(?:[?#]|$)",
    "format": "webvtt",
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".avp-player",
      "controlBarSelector": ".avp-controls > .avp-controls__right",
      "insertBeforeSelector": ".avp-language"
    }
  },
  {
    "id": "updraft",
    "hosts": [
      "updraft.cyfrin.io"
    ],
    "urlPattern": "\\.vtt",
    "format": "webvtt",
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": "media-control-bar > div:nth-of-type(2)",
      "insertBeforeSelector": "media-control-bar > div:nth-of-type(2) > div:nth-of-type(3)"
    }
  },
  {
    "id": "learningsap",
    "hosts": [
      "learning.sap.com"
    ],
    "mount": {
      "videoSelector": "video",
      "controlBarSelector": ".playkit-controls-container .playkit-right-controls",
      "insertBeforeSelector": ".playkit-controls-container .playkit-control-closed-captions"
    }
  },
  {
    "id": "billboard-com",
    "hosts": [
      "www.billboard.com"
    ],
    "mount": {
      "videoSelector": "video[aria-label=\"Connatix video player\"]",
      "containerSelector": ".cnx-main-container, .cnx-player-wrapper"
    }
  },
  {
    "id": "abema-tv",
    "hosts": [
      "abema.tv"
    ],
    "mount": {
      "videoSelector": "#fluffy-video-view video",
      "containerSelector": ".c-vod-EpisodePlayerContainer-screen",
      "controlBarSelector": ".com-vod-VideoControlBar__right",
      "insertBeforeSelector": ".com-vod-VideoControlBar__right > .com-vod-VODScreen__button"
    }
  },
  {
    "id": "whop-com",
    "hosts": [
      "whop.com"
    ],
    "urlPattern": "\\.vtt(?:$|[?#])",
    "mount": {
      "containerSelector": "mux-player"
    }
  },
  {
    "id": "feynmanlectures",
    "hosts": [
      "www.feynmanlectures.caltech.edu"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "videoSelector": "video",
      "containerSelector": "#vidwidthsizer > .video > div:nth-of-type(2) > div",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "div.vjs-subs-caps-button"
    }
  },
  {
    "id": "wistia-hook",
    "hosts": [
      "agencysupremacy.io",
      "dynamous.ai",
      "dynamous.wistia.com",
      "academy.klaviyo.com"
    ],
    "urlPattern": "embed/captions/.*\\.json",
    "mount": {
      "controlBarSelector": ".w-bottom-bar-right-inner.w-css-reset",
      "insertBeforeSelector": ".w-bottom-bar-right-inner.w-css-reset>.w-css-reset:first-child"
    }
  },
  {
    "id": "graphpad",
    "hosts": [
      "www.graphpad.com"
    ],
    "urlPattern": "embed/captions/.*\\.json"
  },
  {
    "id": "wistia",
    "hosts": [
      "ahrefs.com",
      "wistia.net",
      "thinkific.com",
      "courses.kevinpowell.co",
      "learn.ni.com",
      "cgcookie.com",
      "academy.yoast.com",
      "courses.mavenanalytics.io",
      "apclassroom.collegeboard.org",
      "learn.getdbt.com"
    ],
    "urlPattern": "embed/captions/.*\\.json",
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".w-video-wrapper.w-css-reset",
      "controlBarSelector": ".w-bottom-bar-right-inner.w-css-reset",
      "insertBeforeSelector": ".w-bottom-bar-right-inner.w-css-reset>.w-css-reset:first-child"
    }
  },
  {
    "id": "sooplive",
    "hosts": [
      "vod.sooplive.com"
    ],
    "urlPattern": "^https://translate-api\\.sooplive\\.com/subtitle/vod/\\d+(?:[?]|$)",
    "mount": {
      "controlBarSelector": "#player .right_ctrl",
      "insertBeforeSelector": "#player .right_ctrl > .btn_caption"
    }
  },
  {
    "id": "ramp-com",
    "hosts": [
      "ramp.com"
    ],
    "urlPattern": "^https://fast\\.wistia\\.net/embed/captions/[a-z0-9]+\\.json(?:[?]|$)",
    "mount": {
      "containerSelector": "[role=\"dialog\"] wistia-player"
    }
  },
  {
    "id": "msn",
    "hosts": [
      "www.msn.com"
    ],
    "urlPattern": ".*[?&]vtt=true(&.*)?$"
  },
  {
    "id": "www.ti.com.cn",
    "hosts": [
      "www.ti.com.cn"
    ],
    "urlPattern": ".*\\.vtt(\\?.*)?$",
    "mount": {
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": "button.vjs-share-control"
    }
  },
  {
    "id": "edclub.com",
    "hosts": [
      "www.edclub.com"
    ],
    "urlPattern": "\\.vtt$",
    "format": "webvtt",
    "mount": {
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-subs-caps-button"
    }
  },
  {
    "id": "mediaspace",
    "hosts": [
      "mediaspace.illinois.edu"
    ],
    "urlPattern": "\\.vtt$",
    "format": "webvtt",
    "mount": {
      "containerSelector": ".playkit-container",
      "controlBarSelector": ".playkit-bottom-bar .playkit-right-controls",
      "insertBeforeSelector": ".playkit-bottom-bar .playkit-right-controls .playkit-control-closed-captions"
    }
  },
  {
    "id": "nbcnews",
    "hosts": [
      "www.nbcnews.com"
    ],
    "urlPattern": "\\.vtt(?:$|[?#])",
    "mount": {
      "videoSelector": "video.jw-video.jw-reset",
      "controlBarSelector": ".jw-controlbar.jw-reset .jw-button-container",
      "insertBeforeSelector": ".jw-controlbar.jw-reset .jw-button-container .jw-icon-cc"
    }
  },
  {
    "id": "investopedia",
    "hosts": [
      "www.investopedia.com"
    ],
    "urlPattern": ".*\\.vtt(\\?.*)?$",
    "mount": {
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".cc-icon"
    }
  },
  {
    "id": "skool",
    "hosts": [
      "www.skool.com"
    ],
    "urlPattern": "(?:subtitle|captions)/.*\\.vtt"
  },
  {
    "id": "master-dev",
    "hosts": [
      "master.dev"
    ],
    "urlPattern": "\\.vtt(?:$|[?#])",
    "mount": {
      "containerSelector": "div#vjs_video_3",
      "controlBarSelector": ".vjs-control-bar",
      "insertBeforeSelector": ".vjs-fullscreen-control"
    }
  },
  {
    "id": "dramawave-chartdrama",
    "hosts": [
      "dramawave.chartdrama.com"
    ],
    "mount": {
      "videoSelector": "video.video-sub",
      "containerSelector": "div.player-video-frame"
    }
  },
  {
    "id": "kaltura-embed",
    "hosts": [
      "cdnapisec.kaltura.com"
    ],
    "mount": {
      "videoSelector": "video",
      "containerSelector": ".playkit-container"
    }
  },
  {
    "id": "sbs",
    "hosts": [
      "www.sbs.com.au"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "containerSelector": ".bmpui-ui-subtitle-overlay"
    }
  },
  {
    "id": "common-text-track",
    "hosts": [
      "www.typing.com",
      "video-stream-hosting.de",
      "thieme.de",
      "videos.sproutvideo.com",
      "www.ixl.com",
      "play.gumlet.io"
    ],
    "mount": {
      "videoSelector": "video"
    }
  },
  {
    "id": "megaplay",
    "hosts": [
      "megaplay.buzz"
    ],
    "urlPattern": "^(?!(?:[^?#]*/)?thumbnails\\.vtt(?:[?#]|$)).*\\.vtt",
    "mount": {
      "containerSelector": ".jw-wrapper",
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "common-vtt-jw",
    "hosts": [
      "rottentomatoes.com",
      "www.brighttalk.com"
    ],
    "urlPattern": "\\.vtt",
    "mount": {
      "containerSelector": ".jw-wrapper",
      "controlBarSelector": ".jw-button-container",
      "insertBeforeSelector": ".jw-icon-cc"
    }
  },
  {
    "id": "av-tib-eu",
    "hosts": [
      "av.tib.eu"
    ],
    "urlPattern": "^(?:https://av\\.tib\\.eu)?/api/v0/videos/\\d+/transcription/\\d+/vtt(?:[?#]|$)",
    "mount": {
      "videoSelector": "video.vjs-tech",
      "containerSelector": ".video-js",
      "controlBarSelector": ".controls",
      "insertBeforeSelector": "button[aria-label$=\"subtitles\"]"
    }
  },
  {
    "id": "epicreact-dev",
    "hosts": [
      "www.epicreact.dev"
    ],
    "urlPattern": "\\.vtt(?:$|[?#])",
    "mount": {
      "containerSelector": "mux-player"
    }
  },
  {
    "id": "app-acilearning",
    "hosts": [
      "app.acilearning.com"
    ],
    "urlPattern": "\\/tracks\\/[^/?]+\\.vtt(?:$|[?#])",
    "mount": {
      "videoSelector": "video.jw-video.jw-reset",
      "containerSelector": "div#itprotvPlayer",
      "controlBarSelector": "#itprotvPlayer .jw-button-container",
      "insertBeforeSelector": "#itprotvPlayer .jw-icon-cc"
    }
  },
  {
    "id": "app-tonebase",
    "hosts": [
      "app.tonebase.co"
    ],
    "urlPattern": "\\.vtt(?:$|[?#])",
    "mount": {
      "videoSelector": "video#lesson-video-player",
      "containerSelector": "div.jsx-1348039502.videoWrapper.--regular.--noScores",
      "controlBarSelector": "div.jsx-2174343501.jsx-1145801038.jsx-3059934846.playerVolumeControlsWrapper"
    }
  },
  {
    "id": "kaltura",
    "hosts": [
      "kaf.keats.kcl.ac.uk"
    ],
    "mount": {
      "videoSelector": "video"
    }
  },
  {
    "id": "nvidia-on-demand",
    "hosts": [
      "www.nvidia.com"
    ],
    "mount": {
      "videoSelector": ".playkit-player video"
    }
  },
  {
    "id": "common-ebutt",
    "hosts": [
      "www.tagesschau.de"
    ],
    "urlPattern": "\\.xml$",
    "format": "ttml"
  }
];

export function buildPortedSubtitleAdapters(
  createAdapter: PortedAdapterFactory,
): SubtitleAdapter[] {
  return PORTED_SUBTITLE_SPECS.map((spec) => {
    const format: SubtitleNetworkFormat = spec.format ?? "auto";
    const urlPattern =
      spec.urlPattern ??
      (format === "ttml" ? DEFAULT_TTML_PATTERN : DEFAULT_VTT_SRT_PATTERN);
    return createAdapter(spec.id, spec.hosts, urlPattern, format, {
      hostPattern: spec.hostPattern
        ? new RegExp(spec.hostPattern, "i")
        : undefined,
      path: spec.pathPattern ? new RegExp(spec.pathPattern, "i") : undefined,
      mountConfig: spec.mount,
    });
  });
}

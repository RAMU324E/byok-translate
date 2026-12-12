/**
 * Built-in manga/comic site patterns, v1 site-specific image selectors, and custom wildcard/exclusion matcher.
 * Supports:
 * - Exact domain or subdomain match (`rawkuma.net` matches `www.rawkuma.net`)
 * - Wildcard `*` patterns (`wfwf*.com`, `newtoki*.net`, `rawkuma.*`)
 * - Exclusions prefixed with `-` or `!` (`-example.com`, `-*.ads.com`)
 */

export const BUILTIN_MANGA_DOMAINS: readonly string[] = [
  "rawkuma.*",
  "wfwf*.com",
  "wfwf*.net",
  "comic.echooee.cc",
  "newtoki*.net",
  "newtoki*.com",
  "manatoki*.net",
  "manatoki*.com",
  "booktoki*.com",
  "toonkor*.com",
  "toonkor*.net",
  "blacktoon*.com",
  "jmana*.com",
  "copytoon*.com",
  "funbe*.com",
  "tkor*.com",
  "mangadex.org",
  "www.pixiv.net",
  "comic.pixiv.net",
  "www.webtoons.com",
  "m.webtoons.com",
  "*comic.naver.com",
  "nhentai.*",
  "hitomi.la",
  "hitomi.si",
  "hanime1.me",
  "*.hanime1.me",
  "hanime1.com",
  "*.hanime1.com",
  "wnacg.com",
  "www.wnacg*.cc",
  "www.wn*.ru",
  "www.wn*.shop",
  "wn*.cc",
  "wn*.org",
  "18comic.*",
  "jmcomic*.*",
  "copymanga.*",
  "mangacopy.*",
  "baozimh.*",
  "manhuagui.*",
  "komiic.com",
  "jcomic.net",
  "e-hentai.org",
  "exhentai.org",
  "danbooru.donmai.us",
  "gelbooru.com",
  "safebooru.org",
  "yande.re",
  "konachan.com",
  "imhentai.xxx",
  "mangaraw*.*",
  "nicomanga.*",
  "weloma*.*",
  "lovehug.*",
  "klmanga.*",
  "rawlazy.io",
  "xbato.*",
  "comick.*",
  "mangakakalot.*",
  "manganato.*",
  "chapmanganato.*",
  "mangabuddy.*",
  "asuracomic.*",
  "weebcentral.com",
  "batotoo.com",
  "mangatoto.com",
  "mangago.me",
  "tapas.io",
  "dynasty-scans.com",
  "*.fanbox.cc",
  "rawdevart.*",
  "senmanga.*",
  "mangaplus.shueisha.co.jp",
  "shonenjumpplus.com",
  "tonarinoyj.jp",
  "comic-walker.com",
  "pocket.shonenmagazine.com",
  "lezhin.com",
  "www.lezhin.com",
  "www.lezhinus.com",
  "ridibooks.com",
  "view.ridibooks.com",
  "zebrack-comic.shueisha.co.jp",
  "comic-fuz.com",
  "mangadna.com",
  "www.yamibo.com",
  "www.rimacomiplus.jp",
  "viewer.heros-web.com",
  "comic-days.com",
  "comic-top.com",
  "web-ace.jp",
  "www.antbyw.com",
  "jmanga.org",
  "twicomi.com",
  "www.mangaz.com",
  "pash-up.jp",
  "bookwalker.jp",
  "www.colamanga.com",
  "www.ganganonline.com",
  "asuracomic.net",
  "asurascanz.com",
  "allmanga.to",
  "manhwaclan.com",
  "www.corocoro.jp",
  "yymanhua.com",
  "manhwatop.com",
  "palcy.jp",
  "comic-trail.com",
  "templetoons.com",
  "batocomic.net",
  "comic-action.com",
  "m.ac.qq.com",
  "www.sololevelingmangafree.com",
  "syosetu.si",
  "comick.dev",
  "comick.art",
  "younganimal.com",
  "piccoma.com",
  "hentaizap.com",
  "jmanga.sh",
  "globalcomix.com",
  "klz9.com",
  "www.comemh8.com",
  "mangarawjp.me",
  "manga.bilibili.com",
  "w9.kaijimanga.com",
  "m.idmzj.com",
  "mn4u.net",
  "www.animatebookstore.com",
  "ganma.jp",
  "mangafire.to",
  "reaperscans.com",
  "manhuatop.com",
  "play.dlsite.com",
  "ww2.uzakichanmanga.com",
  "comic.naver.com",
  "comic-zenon.com",
  "www.beltoon.jp",
  "manhwaclub.net",
  "jinmangas.com",
  "atsu.moe",
  "www.cmoa.jp",
  "televikun-super-hero-comics.com",
  "klmanga.my",
  "sololevelingfree.vip",
  "rawkuma.net",
  "page.kakao.com",
  "topreadmanga.com",
  "revengeoftheiron-bloodedswordhound.one",
  "poipiku.com",
  "manhuaus.com",
  "www.hmttmh.com",
  "smokingbehindthesupermarket.com",
  "comic-growl.com",
  "jumptoon.com",
  "www.baozimh.com",
  "ww2.mangafreak.me",
  "comic-gardo.com",
  "booklive.jp",
  "www.mrblue.com",
  "mangalove.me",
  "rawdevart.art",
  "manga-shinchan.com",
  "yaoimangaonline.com",
  "nhentaiyaoi.net",
  "www.orchisasia.org",
  "mangalib.org",
  "novelcrow.com",
  "cn.twbzmg.com",
  "nyxscans.com",
  "qimanga.com",
  "mgread.io",
  "뉴토끼대피소.com",
  "블랙툰.co",
  "happytoon01.com",
  "www.twmanga.com",
  "www.mgeko.cc",
  "greentoon.net",
  "mangaoi.net",
  "toptoon.com",
  "acgmhh.com",
  "readcomicsonline.ru",
  "vortexscans.org",
  "freeonlinehd.site",
  "weebrook.com",
  "toonily.com",
  "mangadistrict2.com",
  "manhuaread.com",
  "www.mangaread.org",
  "mangaforfree.net",
  "bakamh.com",
  "yakshascans.com",
  "toonclash.com",
  "rawdex.net",
  "reset-scans.org",
  "cultivationmanhua.com",
  "manhwaread.com",
  "manhwabuddy.com",
  "wto.to",
  "www.sukima.me",
  "comix.to",
  "youngchampion.jp",
  "manga-one.com",
  "book.dmm.com",
  "newmanhwa.com",
  "fxfx302.com",
  "comic-meteor.jp",
  "omegascans.org",
  "readallcomics.com",
  "ranfren.neocities.org",
  "utoon.net",
  "manhuapica.com",
  "www.comic-ryu.jp",
  "www.ctccomic.com",
  "nyaa.fan",
  "www.mangago.me",
  "rinkocomics.com",
  "roliascan.com",
  "novelpia.com",
  "www.zerobywai.com",
  "toongod.cc",
  "kingofshojo.com",
  "lrr.tvc-16.science",
  "mangarawad.org",
  "manga-park.com",
  "mangaflame.org",
  "manhwa404.com",
  "xmanga.org",
  "florascans.net",
  "comic.mf-fleur.jp",
  "manhwaus.org",
  "www.tichct.org",
  "manhuaplus.org",
  "www.manhuazhan.com",
  "blossommanga.com",
  "w226.npdn.top",
  "komiku.com",
  "webtoonraw.com",
  "kissmanga.in",
  "02.ikiru.wtf",
  "mangahub.ru",
  "ezmanga.org",
  "magustoon.org",
  "violetscans.org",
  "www.publicdiplomacymagazine.com",
  "raw1001.net",
  "mkissa.to",
  "www.iqiyi.com",
  "kagane.to",
  "soraraw.com",
  "gomuraw.biz",
  "webtoonscan.com",
  "www.zipcomic.com",
  "www.zerobywzz.com",
  "dokusho-ojikan.jp",
  "www.bomtoon.com",
  "www.copymanga.site",
  "readcomiconline.li",
  "championcross.jp",
  "mechacomic.jp",
  "kuragebunch.com",
  "ichicomi.com",
  "rookie.shonenjump.com",
  "manhwa-raw.com",
  "s1.managall.com",
  "manhwato.com",
  "www.kuaikanmanhua.com",
  "mangapark.net",
  "www.mangasuika.com",
  "www.firemanga.com",
  "www.lmanga.com",
  "manhwahub.net",
  "manhuatop.org",
  "aedexnox.vxviral.xyz",
  "manhuabika.com",
  "rawotaku.com",
  "pixiv.app",
  "speed-manga.com",
  "www.yomonga.com",
  "global.manga-up.com",
  "mangaball.net",
  "yanmaga.jp",
  "viewer.bookhodai.jp",
  "play.comipo.app",
  "arenascan.com",
  "luvyaa.my.id",
  "toondex.co",
  "manwadd.cc",
  "saucemanhwa.com",
  "www.mangakoinu.com",
  "comicmanga.cc",
  "www.mangajikan.com",
  "www.manhwaden.com",
  "dvamh-vzwp7.top",
  "www.comico.jp",
  "www.manhwas.men",
  "www.sunday-webry.com",
  "ynjn.jp",
  "mangayun.com",
  "manhwaweb.com",
  "a-i-manga.com",
  "*.xn--h10b90bbmq49b63sq4e.com",
  "m.뉴토끼대피소.com",
  "m.블랙툰.co",
  "mangaplus.shueisha.*",
  "zebrack-comic.shueisha.*",
  "hentairox.com",
  "fhentai.net",
  "baramangaonline.com",
  "jmanga.*",
  "*.jmanga.*",
  "www.wnacg.com",
  "www.wn02.cc",
  "www.wnacg.ru",
  "nhentai.net",
  "6hentai.net",
  "nhentai.com",
  "kemono.su",
  "kemono.cr",
  "pawchive.pw",
  "topcomicporno.com",
  "www.wn01.*",
  "pixhentai.com",
  "kaynscan.org",
  "www.manhwaread.com",
  "*.bookwalker.jp",
  "jmcomic-zzz.one",
  "ex.fangliding.*",
  "nhentai.xxx",
  "mangatoto.net",
  "readmanga18.com",
  "manga18.club",
  "www.177picyy.com",
  "hanimeone.me",
  "manhwaraw18.com",
  "nhentai.to",
  "*.mrblue.com",
  "jumptoon-next.com",
  "www.mangasincensura.com",
  "mangarawad.blog",
  "mangarawad.buzz",
  "manhwahentai.io",
  "beehentai.com",
  "rokuhentai.com",
  "wfwf395.com",
  "wfwf399.com",
  "manga18.me",
  "momon-ga.com",
  "rawkuma.com",
  "komiku.one",
  "manga18fx.cc",
  "rule34.xxx",
  "www.wn03.ru",
  "manhwa18.net",
  "cartoonporn.to",
  "e621.net",
  "batcave.biz",
  "www.twbzmg.com",
  "demonicscans.org",
  "18comic.vip",
  "www.wn09.shop",
  "nyraxmanga.com",
  "tiamanhwa.net",
  "www.yinmh.com",
  "*.uzakichanmanga.com",
  "book18.fans",
  "*.ganganonline.com",
  "bato.to",
  "battwo.com",
  "bato.si",
  "mto.to",
  "asurascans.com",
  "allporncomic.com",
  "*.mangaz.com",
  "girls-h-comics.com",
  "gaugau.futabanet_block_too_much.jp",
  "web-ace.*",
  "www.omegascans.org",
  "rcostation.xyz",
  "rimacomiplus.jp",
  "jumptoon_tiaoman.com",
  "comick.io",
  "manga18fx.com",
  "bakamh.ru",
  "ero18x.com",
  "mangaforfree.com",
  "seiga.nicovideo.*",
  "sp.*.nicovideo.*",
  "sexkomix2.com",
  "mangapark.to",
  "mangapark.org",
  "zbato.org",
  "share.ganma.jp",
  "tkr*.com",
  "manhwa18.com",
  "www.hentai.name",
  "*.dlsite.com",
  "manhuahot.com",
  "jestful.net",
  "manwadb.cc",
  "manwadb.xyz",
  "manwath.cc",
  "manwa.me",
  "manwa*.*",
  "saucemanhwa.org",
  "rawfree.*",
  "xbato.com",
  "comic-store-viewer.pixiv.net",
  "hentaipaw.com",
  "ja.hentaipaw.com",
  "about.webtoon.com",
  "t1.xtoon2.com",
  "t1.xtoon365.com",
  "read.amazon.com",
  "read.amazon.co.jp",
  "mangamillion.shueisha.co.jp",
  "failurframe.com",
  "m.fanfox.net",
  "toonkor*.org",
  "comix.ws",
  "kencomics.com",
  "www.wmanhua.com",
  "18mh.net",
  "rokaricomics.com",
  "www.zerobyw33.com",
  "violetmanga.com",
  "comics.8muses.com",
  "comicland.org",
  "mangahub.io",
  "comic-earthstar.com",
  "skebetter.com",
  "evascans.net",
  "webtoon.kakao.com"
];

export interface MangaSiteSelectorRule {
  id: string;
  matches: readonly string[];
  imageSelectors: readonly string[];
  inValidSrcRegex?: readonly string[];
}

export const MANGA_SITE_SELECTORS: readonly MangaSiteSelectorRule[] = [
  {
    "id": "fanbox",
    "matches": [
      "*.fanbox.cc"
    ],
    "imageSelectors": [
      "[class^='LazyImage__ImageWrapper'] img"
    ]
  },
  {
    "id": "ko-comic",
    "matches": [
      "*comic.naver.com"
    ],
    "imageSelectors": [
      ".toon_view_lst img",
      ".wt_viewer img"
    ],
    "inValidSrcRegex": [
      "bg_transparency.png"
    ]
  },
  {
    "id": "ko-commic",
    "matches": [
      "*.xn--h10b90bbmq49b63sq4e.com",
      "m.뉴토끼대피소.com",
      "뉴토끼대피소.com",
      "funbe*.com",
      "happytoon01.com",
      "tkor*.com",
      "m.블랙툰.co",
      "블랙툰.co",
      "www.twmanga.com",
      "www.mgeko.cc",
      "greentoon.net",
      "dynasty-scans.com",
      "mangaoi.net",
      "toonkor*.org"
    ],
    "imageSelectors": [
      "#toon_content_imgs img",
      "#toon_img img",
      ".webtoon-read-section img",
      "#chapter-reader img",
      ".toon_content img",
      "#image img",
      ".item-chapter img"
    ],
    "inValidSrcRegex": [
      "loading.svg"
    ]
  },
  {
    "id": "mangaplus-shueisha",
    "matches": [
      "mangaplus.shueisha.*"
    ],
    "imageSelectors": [
      ".zao-surface .zao-image",
      ".story-see-content img"
    ]
  },
  {
    "id": "zebrack-shueisha",
    "matches": [
      "zebrack-comic.shueisha.*",
      "mangamillion.shueisha.co.jp"
    ],
    "imageSelectors": [
      ".eAvsta_root img.G54Y0W_page"
    ]
  },
  {
    "id": "rawlazy",
    "matches": [
      "rawlazy.io"
    ],
    "imageSelectors": [
      ".z_content img"
    ],
    "inValidSrcRegex": [
      "load.gif"
    ]
  },
  {
    "id": "klz9",
    "matches": [
      "klz9.com"
    ],
    "imageSelectors": [
      ".chapter-img"
    ]
  },
  {
    "id": "nyxscans",
    "matches": [
      "nyxscans.com"
    ],
    "imageSelectors": [
      "figure img[src*=nyxscans]"
    ]
  },
  {
    "id": "toptoon",
    "matches": [
      "toptoon.com"
    ],
    "imageSelectors": [
      ".comic_img img",
      ".comic_img canvas[data]"
    ]
  },
  {
    "id": "hentairox.com",
    "matches": [
      "hentairox.com"
    ],
    "imageSelectors": [
      ".container img[class*='image']"
    ]
  },
  {
    "id": "comemh8",
    "matches": [
      "www.comemh8.com"
    ],
    "imageSelectors": [
      ".img-box img"
    ]
  },
  {
    "id": "baramangaonline",
    "matches": [
      "baramangaonline.com"
    ],
    "imageSelectors": [
      ".entry-inner > div > a > img"
    ]
  },
  {
    "id": "hitomi",
    "matches": [
      "hitomi.la",
      "hitomi.si"
    ],
    "imageSelectors": [
      "#comicImages img",
      "#mobileImages img",
      ".chapter-img > img"
    ]
  },
  {
    "id": "acgmhh",
    "matches": [
      "acgmhh.com"
    ],
    "imageSelectors": [
      ".manga-picture img"
    ]
  },
  {
    "id": "jmanga",
    "matches": [
      "jmanga.*",
      "*.jmanga.*"
    ],
    "imageSelectors": [
      ".container-reader-chapter img"
    ],
    "inValidSrcRegex": [
      "data:image/gif"
    ]
  },
  {
    "id": "twicomi",
    "matches": [
      "twicomi.com"
    ],
    "imageSelectors": [
      ".image img"
    ]
  },
  {
    "id": "wnacg",
    "matches": [
      "wnacg.com",
      "www.wnacg.com",
      "www.wn02.cc",
      "www.wnacg.ru",
      "www.wnacg*.cc"
    ],
    "imageSelectors": [
      "#imgarea img",
      "#img_list img"
    ]
  },
  {
    "id": "readcomicsonline",
    "matches": [
      "readcomicsonline.ru"
    ],
    "imageSelectors": [
      "#all img.img-responsive",
      "#ppp img.img-responsive",
      "img#reader-img"
    ],
    "inValidSrcRegex": [
      "data:image/gif"
    ]
  },
  {
    "id": "nhentai",
    "matches": [
      "nhentai.net",
      "6hentai.net",
      "nhentai.com",
      "vortexscans.org"
    ],
    "imageSelectors": [
      "#image-container img",
      ".image-container img",
      "div[id^=page] img"
    ]
  },
  {
    "id": "kemono",
    "matches": [
      "kemono.su",
      "kemono.cr",
      "pawchive.pw"
    ],
    "imageSelectors": [
      ".post__thumbnail figure img"
    ]
  },
  {
    "id": "iframe-manga",
    "matches": [
      "freeonlinehd.site",
      "weebrook.com"
    ],
    "imageSelectors": [
      ".page-break img[class*='lazyloaded']"
    ],
    "inValidSrcRegex": [
      "blank.gif"
    ]
  },
  {
    "id": "toonily",
    "matches": [
      "toonily.com"
    ],
    "imageSelectors": [
      ".page-break.no-gaps img"
    ],
    "inValidSrcRegex": [
      "blank.gif"
    ]
  },
  {
    "id": "mangadistrict-manhwaclan",
    "matches": [
      "mangadistrict2.com",
      "manhwaclan.com",
      "manhuaread.com",
      "www.mangaread.org",
      "mangaforfree.net",
      "bakamh.com",
      "yakshascans.com",
      "topcomicporno.com",
      "toonclash.com",
      "rawdex.net",
      "reset-scans.org",
      "cultivationmanhua.com",
      "freeonlinehd.site",
      "weebrook.com"
    ],
    "imageSelectors": [
      ".page-break.no-gaps img",
      ".page-break img[class*='lazyloaded']"
    ],
    "inValidSrcRegex": [
      "blank.gif"
    ]
  },
  {
    "id": "wn01",
    "matches": [
      "www.wn01.*"
    ],
    "imageSelectors": [
      "#img_list img",
      "#content img[id*=img]"
    ]
  },
  {
    "id": "manhwaclub",
    "matches": [
      "manhwaclub.net"
    ],
    "imageSelectors": [
      ".reading-content .page-break.no-gaps img.wp-manga-chapter-img"
    ]
  },
  {
    "id": "jinmangas",
    "matches": [
      "jinmangas.com"
    ],
    "imageSelectors": [
      ".reading-content .page-break.no-gaps img.wp-manga-chapter-img"
    ]
  },
  {
    "id": "manhwaread",
    "matches": [
      "manhwaread.com",
      "www.manhwaread.com"
    ],
    "imageSelectors": [
      "#imagesList img.reading-image",
      "#imagesList .reading-page img",
      "#imagesList img"
    ],
    "inValidSrcRegex": [
      "data:,"
    ]
  },
  {
    "id": "manhwabuddy",
    "matches": [
      "manhwabuddy.com"
    ],
    "imageSelectors": [
      ".reading-content img"
    ]
  },
  {
    "id": "wto.to",
    "matches": [
      "wto.to"
    ],
    "imageSelectors": [
      "div[name='image-item'] > div > img"
    ]
  },
  {
    "id": "pash-up",
    "matches": [
      "pash-up.jp"
    ],
    "imageSelectors": [
      "#canvasCluster canvas[data]",
      "#viewport1 canvas[data]"
    ]
  },
  {
    "id": "bookwalker",
    "matches": [
      "*.bookwalker.jp"
    ],
    "imageSelectors": [
      "#renderer .currentScreen canvas:not(.imt-img)"
    ]
  },
  {
    "id": "h-comic-canvas",
    "matches": [
      "www.sukima.me",
      "piccoma.com",
      "jmcomic-zzz.one",
      "comix.to",
      "pocket.shonenmagazine.com",
      "youngchampion.jp",
      "manga-one.com",
      "book.dmm.com",
      "comix.ws"
    ],
    "imageSelectors": [
      ".slick-track canvas[data]",
      ".PCM-viewer2_canvas_wrap canvas[data]",
      ".scramble-page canvas[data]",
      ".rpage-main__inner img",
      ".rpage-page__img[data]",
      ".c-viewer__comic canvas[data]",
      ".-cv-page-canvas canvas[data]",
      "[class*='slide_container'] img",
      ".page canvas[data]"
    ]
  },
  {
    "id": "manhwaweb",
    "matches": [
      "manhwaweb.com"
    ],
    "imageSelectors": [
      "img[src^='https://img2mw.xyz/manhwas/']",
      ".flex.flex-col.items-center.w-full img.w-full"
    ]
  },
  {
    "id": "colamanga",
    "matches": [
      "www.colamanga.com"
    ],
    "imageSelectors": [
      ".mh_comicpic img"
    ]
  },
  {
    "id": "bato",
    "matches": [
      "bato.to",
      "battwo.com",
      "bato.si",
      "mto.to"
    ],
    "imageSelectors": [
      "#viewer img",
      "div[name='image-item'] > div > img",
      "[data-name='image-item'] img"
    ]
  },
  {
    "id": "asuracomic",
    "matches": [
      "asuracomic.net"
    ],
    "imageSelectors": [
      "img[alt^='chapter page']"
    ]
  },
  {
    "id": "asurascanz",
    "matches": [
      "asurascanz.com"
    ],
    "imageSelectors": [
      "#readerarea img[loading='lazy'][alt*=' - PAGE ']"
    ]
  },
  {
    "id": "asurascans",
    "matches": [
      "asurascans.com"
    ],
    "imageSelectors": [
      "[data-page] img"
    ]
  },
  {
    "id": "lezhinus",
    "matches": [
      "www.lezhinus.com"
    ],
    "imageSelectors": [
      "#scroll-list img",
      "[class^='scrollView'] img",
      "[class^='scrollView'] canvas[data]",
      ".scroll-view [data-cut-index] > img[src*='/contents/scrolls/']:not(.imt-img)"
    ]
  },
  {
    "id": "allmanga",
    "matches": [
      "allmanga.to"
    ],
    "imageSelectors": [
      "#pictureViewer img"
    ],
    "inValidSrcRegex": [
      "data:image/gif"
    ]
  },
  {
    "id": "allporncomic",
    "matches": [
      "allporncomic.com"
    ],
    "imageSelectors": [
      ".read-container img"
    ]
  },
  {
    "id": "mangaz",
    "matches": [
      "*.mangaz.com"
    ],
    "imageSelectors": [
      ".page_image canvas[data]",
      ".page_image img"
    ]
  },
  {
    "id": "girls-h-comics",
    "matches": [
      "girls-h-comics.com"
    ],
    "imageSelectors": [
      ".moviebese img"
    ],
    "inValidSrcRegex": [
      "data:image/gif"
    ]
  },
  {
    "id": "futabanet",
    "matches": [
      "gaugau.futabanet_block_too_much.jp"
    ],
    "imageSelectors": [
      ".works_tateyomi__wrap img",
      ".pt-img img"
    ]
  },
  {
    "id": "web-ace",
    "matches": [
      "web-ace.*"
    ],
    "imageSelectors": [
      "img.viewerFixedImage"
    ]
  },
  {
    "id": "omegascans",
    "matches": [
      "reaperscans.com",
      "www.omegascans.org"
    ],
    "imageSelectors": [
      "main #content .container .flex-col img[data-src]",
      "main #content .container .flex-col img[src]"
    ]
  },
  {
    "id": "dokusho-ojikan.jp",
    "matches": [
      "dokusho-ojikan.jp"
    ],
    "imageSelectors": [
      ".content.zoomable canvas[data]"
    ]
  },
  {
    "id": "idmzj",
    "matches": [
      "m.idmzj.com"
    ],
    "imageSelectors": [
      ".scrollbar-demo-item img",
      "#commicBox div img"
    ]
  },
  {
    "id": "bomtoon",
    "matches": [
      "www.bomtoon.com"
    ],
    "imageSelectors": [
      ".printView canvas[data]"
    ],
    "inValidSrcRegex": [
      ".svg"
    ]
  },
  {
    "id": "yamibo",
    "matches": [
      "www.yamibo.com"
    ],
    "imageSelectors": [
      ".needsclick img"
    ]
  },
  {
    "id": "copymanga",
    "matches": [
      "www.copymanga.site"
    ],
    "imageSelectors": [
      ".comicContent-list img"
    ],
    "inValidSrcRegex": [
      "loading.jpg"
    ]
  },
  {
    "id": "readcomiconline",
    "matches": [
      "readcomiconline.li",
      "rcostation.xyz"
    ],
    "imageSelectors": [
      "#divImage img",
      ".page-chapter img",
      "div[style*='images/loading.gif'] img"
    ],
    "inValidSrcRegex": [
      "blank.gif"
    ]
  },
  {
    "id": "championcross.jp",
    "matches": [
      "championcross.jp"
    ],
    "imageSelectors": [
      ".js-page-area canvas[data]",
      "img.page-image.js-page-image",
      "img[class$=\"_page\"]",
      "[class='-cv-page-canvas'] canvas[data]"
    ]
  },
  {
    "id": "comic-zenon",
    "matches": [
      "comic-zenon.com"
    ],
    "imageSelectors": [
      "canvas.page-image.js-page-image",
      ".link-slot img",
      ".page-area img"
    ]
  },
  {
    "id": "mechacomic.jp",
    "matches": [
      "mechacomic.jp"
    ],
    "imageSelectors": [
      "img[class*='PageContainer__Image']"
    ],
    "inValidSrcRegex": [
      "data:image/gif",
      "data:image/png"
    ]
  },
  {
    "id": "shonenjumpplus",
    "matches": [
      "shonenjumpplus.com",
      "viewer.heros-web.com",
      "comic-days.com",
      "www.corocoro.jp",
      "tonarinoyj.jp",
      "rimacomiplus.jp",
      "kuragebunch.com",
      "comic-gardo.com",
      "ichicomi.com",
      "rookie.shonenjump.com"
    ],
    "imageSelectors": [
      ".js-page-area canvas[data]",
      "img.page-image.js-page-image",
      "img[class$=\"_page\"]",
      "[class='-cv-page-canvas'] canvas[data]",
      ".link-slot img",
      ".c-viewer__comic img",
      ".c-viewer__comic canvas[data]",
      "img.js-page-image"
    ]
  },
  {
    "id": "comic-top",
    "matches": [
      "comic-top.com"
    ],
    "imageSelectors": [
      ".page-wrapper img",
      ".reader-area img"
    ]
  },
  {
    "id": "mangafire",
    "matches": [
      "mangafire.to"
    ],
    "imageSelectors": [
      "#page-wrapper img",
      ".reader__page img.reader-img",
      ".swiper-slide-active .reader-img"
    ],
    "inValidSrcRegex": [
      "data:,"
    ]
  },
  {
    "id": "jumptoon",
    "matches": [
      "jumptoon_tiaoman.com",
      "jumptoon.com"
    ],
    "imageSelectors": [
      "#viewer-scroller canvas[data]",
      "body canvas[data]"
    ]
  },
  {
    "id": "comic-trail",
    "matches": [
      "comic-trail.com"
    ],
    "imageSelectors": [
      "p.js-page-area"
    ]
  },
  {
    "id": "comic-walker",
    "matches": [
      "comic-walker.com"
    ],
    "imageSelectors": [
      "[class^='_mainScreen'] canvas[data]"
    ]
  },
  {
    "id": "comick",
    "matches": [
      "comick.io",
      "comick.art"
    ],
    "imageSelectors": [
      ".reader-container div[id*=\"page\"] img",
      ".overflow-auto.select-none > img"
    ]
  },
  {
    "id": "manga18fx",
    "matches": [
      "manga18fx.com",
      "bakamh.ru"
    ],
    "imageSelectors": [
      ".page-break img"
    ]
  },
  {
    "id": "manhwa-raw",
    "matches": [
      "manhwa-raw.com",
      "ero18x.com",
      "mangaforfree.com"
    ],
    "imageSelectors": [
      ".reading-content img"
    ]
  },
  {
    "id": "managall",
    "matches": [
      "s1.managall.com"
    ],
    "imageSelectors": [
      "#viewContent img"
    ],
    "inValidSrcRegex": [
      "data:image/gif"
    ]
  },
  {
    "id": "manhwato",
    "matches": [
      "manhwato.com"
    ],
    "imageSelectors": [
      ".page-chapter img"
    ]
  },
  {
    "id": "manhwatop",
    "matches": [
      "manhwatop.com"
    ],
    "imageSelectors": [
      ".page-break img:not(.lazyloading)[src*=\"https://\"]"
    ],
    "inValidSrcRegex": [
      "loading6.svg"
    ]
  },
  {
    "id": "pixiv",
    "matches": [
      "www.pixiv.net"
    ],
    "imageSelectors": [
      "[data-page] > img[src]",
      "[dir='vert'] > div > div:first-child img",
      "[dir='vert'] > div > div:nth-child(2) img",
      ".img-wrapper img[class='page']",
      "[role=\"presentation\"] img",
      ".manga-page img[src*=\"webp\"]",
      ".manga-page .c-relative img[src*=\"jpg\"]",
      ".zoomable-area img",
      ".manga-page img",
      "[class*='style_manga-pages__'] > [class*='style_manga-page__'] > a > img[src]"
    ],
    "inValidSrcRegex": [
      "/100x100/",
      "/user-profile/"
    ]
  },
  {
    "id": "nicovideo",
    "matches": [
      "seiga.nicovideo.*"
    ],
    "imageSelectors": [
      ".page .note canvas:first-child",
      ".page .note > img:first-child"
    ],
    "inValidSrcRegex": [
      "placeholder.png"
    ]
  },
  {
    "id": "h5_nicovideo",
    "matches": [
      "sp.*.nicovideo.*"
    ],
    "imageSelectors": [
      ".react-swipe-container  canvas[data]",
      "[role=\"presentation\"] canvas[data]"
    ],
    "inValidSrcRegex": [
      "placeholder.png"
    ]
  },
  {
    "id": "comic-fuz",
    "matches": [
      "comic-fuz.com"
    ],
    "imageSelectors": [
      "[class*='viewer_wrapper'] img",
      "[class*='InternalViewer_viewer'] img",
      "[class*='InternalViewer_verticalViewer'] img"
    ],
    "inValidSrcRegex": [
      ".svg"
    ]
  },
  {
    "id": "mangadex",
    "matches": [
      "mangadex.org"
    ],
    "imageSelectors": [
      "[class*='reader-pages'] img",
      "img[class*='img sp limit-width limit-height mx-auto']"
    ]
  },
  {
    "id": "atsu-moe",
    "matches": [
      "atsu.moe"
    ],
    "imageSelectors": [
      "img[src*='/static/pages/']"
    ]
  },
  {
    "id": "kuaikanmanhua",
    "matches": [
      "www.kuaikanmanhua.com"
    ],
    "imageSelectors": [
      ".img-box img",
      ".comic-pics img"
    ],
    "inValidSrcRegex": [
      "^data:image/gif;",
      "/image/141224/90rfivtqc\\.jpg-t\\.w1280\\.jpg\\.h(?:\\?|$)"
    ]
  },
  {
    "id": "sexkomix2",
    "matches": [
      "sexkomix2.com"
    ],
    "imageSelectors": [
      ".fancybox img"
    ]
  },
  {
    "id": "mangapark",
    "matches": [
      "mangapark.net",
      "mangapark.to",
      "mangapark.org"
    ],
    "imageSelectors": [
      "div[data-name='image-show'] img"
    ]
  },
  {
    "id": "templetoons",
    "matches": [
      "templetoons.com"
    ],
    "imageSelectors": [
      "img[alt^='Chapter']"
    ]
  },
  {
    "id": "poipiku",
    "matches": [
      "poipiku.com"
    ],
    "imageSelectors": [
      "img#HowToImage.HowToImage"
    ]
  },
  {
    "id": "batocomic",
    "matches": [
      "batocomic.net",
      "zbato.org"
    ],
    "imageSelectors": [
      "div[name='image-item'] img"
    ]
  },
  {
    "id": "mangasuika",
    "matches": [
      "www.mangasuika.com"
    ],
    "imageSelectors": [
      ".box_doc img"
    ]
  },
  {
    "id": "firemanga",
    "matches": [
      "www.firemanga.com"
    ],
    "imageSelectors": [
      ".imageChap img"
    ]
  },
  {
    "id": "ganma",
    "matches": [
      "share.ganma.jp",
      "ganma.jp"
    ],
    "imageSelectors": [
      "div[data-testid*=\"ReaderFrameForHorizontal\"] div.flex.flex-row-reverse div img"
    ]
  },
  {
    "id": "manhwahub",
    "matches": [
      "manhwahub.net",
      "manhuatop.org",
      "aedexnox.vxviral.xyz"
    ],
    "imageSelectors": [
      ".page-break img"
    ]
  },
  {
    "id": "hentaizap",
    "matches": [
      "hentaizap.com"
    ],
    "imageSelectors": [
      ".fw_img img#fimg:first-of-type",
      "#readerApp img#readerImg"
    ]
  },
  {
    "id": "younganimal",
    "matches": [
      "younganimal.com"
    ],
    "imageSelectors": [
      "#xCVPages img",
      "#xCVPages canvas[data]"
    ]
  },
  {
    "id": "bilibili-manga",
    "matches": [
      "manga.bilibili.com"
    ],
    "imageSelectors": [
      ".image-container canvas[data]",
      "canvas#aniber-reader.aniber-reader-stage"
    ]
  },
  {
    "id": "comic-growl",
    "matches": [
      "comic-growl.com"
    ],
    "imageSelectors": [
      ".-cv-page-content img",
      ".-cv-page-content canvas[data]"
    ]
  },
  {
    "id": "manhuabika",
    "matches": [
      "manhuabika.com"
    ],
    "imageSelectors": [
      "#chapter-images-id img[class*=\"lazyloaded\"]",
      "img.vw-image"
    ]
  },
  {
    "id": "comic-action",
    "matches": [
      "comic-action.com"
    ],
    "imageSelectors": [
      "canvas.page-image"
    ]
  },
  {
    "id": "animatebookstore",
    "matches": [
      "www.animatebookstore.com"
    ],
    "imageSelectors": [
      ".view-sheet-container canvas[data]",
      ".viewport canvas[data]"
    ]
  },
  {
    "id": "hanime1",
    "matches": [
      "hanime1.me",
      "*.hanime1.me",
      "hanime1.com",
      "*.hanime1.com"
    ],
    "imageSelectors": [
      "#comic-content-wrapper img"
    ]
  },
  {
    "id": "rawotaku",
    "matches": [
      "rawotaku.com"
    ],
    "imageSelectors": [
      ".iv-card.loader.shuffled.active img",
      ".iv-card.loader.shuffled img"
    ]
  },
  {
    "id": "speed-manga",
    "matches": [
      "speed-manga.com",
      "evascans.net"
    ],
    "imageSelectors": [
      "#readerarea img"
    ],
    "inValidSrcRegex": [
      ".svg"
    ]
  },
  {
    "id": "cmoa",
    "matches": [
      "booklive.jp",
      "www.yomonga.com",
      "www.cmoa.jp"
    ],
    "imageSelectors": [
      ".pt-img img"
    ]
  },
  {
    "id": "televikun-super-hero-comics",
    "matches": [
      "televikun-super-hero-comics.com"
    ],
    "imageSelectors": [
      ".pt-img img"
    ]
  },
  {
    "id": "global.manga",
    "matches": [
      "global.manga-up.com"
    ],
    "imageSelectors": [
      "[class*='page_container'] img"
    ]
  },
  {
    "id": "mangaball",
    "matches": [
      "mangaball.net"
    ],
    "imageSelectors": [
      "#mangaPages img"
    ],
    "inValidSrcRegex": [
      "data:image/svg"
    ]
  },
  {
    "id": "mangadna",
    "matches": [
      "mangadna.com"
    ],
    "imageSelectors": [
      ".read-content img.loading.myx01[data-src][alt*=' Page ']"
    ]
  },
  {
    "id": "yanmaga.jp",
    "matches": [
      "yanmaga.jp",
      "viewer.bookhodai.jp"
    ],
    "imageSelectors": [
      ".pt-img img"
    ]
  },
  {
    "id": "tkr-manga",
    "matches": [
      "tkr*.com"
    ],
    "imageSelectors": [
      "#tnimg img",
      "div#tnimg img.lazyload-img"
    ]
  },
  {
    "id": "mgread.io",
    "matches": [
      "mgread.io"
    ],
    "imageSelectors": [
      "div#chapter-content img"
    ]
  },
  {
    "id": "manhwa18.com",
    "matches": [
      "manhwa18.com"
    ],
    "imageSelectors": [
      "div#chapter-content img[data-src]"
    ]
  },
  {
    "id": "play.comipo.app",
    "matches": [
      "play.comipo.app"
    ],
    "imageSelectors": [
      "div[data-testid*=\"placeholder\"] > img",
      "div[class*=\"_placeholder_\"] > img[class*=\"_page_\"]"
    ]
  },
  {
    "id": "mangafreak",
    "matches": [
      "ww2.mangafreak.me"
    ],
    "imageSelectors": [
      "img#gohere"
    ]
  },
  {
    "id": "page.kakao",
    "matches": [
      "page.kakao.com"
    ],
    "imageSelectors": [
      ".image-container img[loading='lazy']"
    ]
  },
  {
    "id": "arenascan",
    "matches": [
      "arenascan.com",
      "luvyaa.my.id"
    ],
    "imageSelectors": [
      "#readerarea img"
    ],
    "inValidSrcRegex": [
      ".svg"
    ]
  },
  {
    "id": "hentai.name",
    "matches": [
      "www.hentai.name"
    ],
    "imageSelectors": [
      "#image-container img"
    ]
  },
  {
    "id": "dlsite",
    "matches": [
      "*.dlsite.com"
    ],
    "imageSelectors": [
      "[class*=\"_page_container\"] img",
      "[class*=\"imageViewerRender\"] canvas[data]",
      "ul.contents-img li > img"
    ]
  },
  {
    "id": "manhuaus.com",
    "matches": [
      "manhuaus.com",
      "manhuahot.com"
    ],
    "imageSelectors": [
      "div.page-break > img"
    ]
  },
  {
    "id": "toondex",
    "matches": [
      "toondex.co"
    ],
    "imageSelectors": [
      "img[id*='row']"
    ]
  },
  {
    "id": "jestful",
    "matches": [
      "jestful.net"
    ],
    "imageSelectors": [
      "#list-imga > p img"
    ]
  },
  {
    "id": "manwadd",
    "matches": [
      "manwadd.cc",
      "manwadb.cc",
      "manwadb.xyz",
      "manwath.cc",
      "manwa.me",
      "manwa*.*"
    ],
    "imageSelectors": [
      ".img-content img",
      "#showimgcontent figure.cImg > img[src^='blob:']"
    ],
    "inValidSrcRegex": [
      "imagecover3.jpg"
    ]
  },
  {
    "id": "saucemanhwa",
    "matches": [
      "saucemanhwa.com",
      "saucemanhwa.org"
    ],
    "imageSelectors": [
      ".chapter-content img",
      ".image-item img"
    ]
  },
  {
    "id": "kaijimanga",
    "matches": [
      "w9.kaijimanga.com",
      "rawfree.*",
      "failurframe.com"
    ],
    "imageSelectors": [
      ".entry-content img"
    ]
  },
  {
    "id": "mangakoinu",
    "matches": [
      "www.mangakoinu.com"
    ],
    "imageSelectors": [
      ".more-box img"
    ]
  },
  {
    "id": "comicmanga",
    "matches": [
      "comicmanga.cc"
    ],
    "imageSelectors": [
      ".images-chapter img"
    ]
  },
  {
    "id": "mangajikan",
    "matches": [
      "www.mangajikan.com"
    ],
    "imageSelectors": [
      ".more-box img"
    ]
  },
  {
    "id": "manhwaden",
    "matches": [
      "www.manhwaden.com"
    ],
    "imageSelectors": [
      ".read-container p img"
    ]
  },
  {
    "id": "sololevelingmangafree",
    "matches": [
      "www.sololevelingmangafree.com"
    ],
    "imageSelectors": [
      ".entry-inner p img"
    ]
  },
  {
    "id": "palcy",
    "matches": [
      "palcy.jp"
    ],
    "imageSelectors": [
      "ul.pages li img"
    ]
  },
  {
    "id": "xbato",
    "matches": [
      "xbato.com"
    ],
    "imageSelectors": [
      "div[name=\"image-items\"] img",
      "#viewer div img"
    ]
  },
  {
    "id": "hentaipaw",
    "matches": [
      "hentaipaw.com",
      "ja.hentaipaw.com"
    ],
    "imageSelectors": [
      ".yarl__carousel img",
      ".yarl__container .yarl__fullsize  img"
    ]
  },
  {
    "id": "mn4u",
    "matches": [
      "mn4u.net"
    ],
    "imageSelectors": [
      "#list-imga img"
    ]
  },
  {
    "id": "img-ob-src",
    "matches": [
      "imhentai.xxx",
      "www.webtoons.com",
      "m.webtoons.com",
      "about.webtoon.com"
    ],
    "imageSelectors": [
      ".next_img img",
      ".viewer_img img"
    ],
    "inValidSrcRegex": [
      "bg_transparency.png"
    ]
  },
  {
    "id": "18comic",
    "matches": [
      "18comic.vip"
    ],
    "imageSelectors": [
      ".scramble-page canvas[data]",
      ".scramble-page img"
    ],
    "inValidSrcRegex": [
      "blank.jpg"
    ]
  },
  {
    "id": "lezhin",
    "matches": [
      "lezhin.com",
      "www.lezhin.com"
    ],
    "imageSelectors": [
      "div[class*='scrollViewCut'] img:not(.imt-img)",
      "div[class*='scrollViewCut'] canvas[data]",
      "div[data-cut-index] img:not(.imt-img)",
      "div[data-cut-index] canvas[data]",
      ".scroll-view > div > img:not(.imt-img)"
    ]
  },
  {
    "id": "beltoon",
    "matches": [
      "www.beltoon.jp"
    ],
    "imageSelectors": [
      "#__next .printView div[width][height] > img[alt='image']"
    ]
  },
  {
    "id": "ridibooks-preview",
    "matches": [
      "ridibooks.com"
    ],
    "imageSelectors": [
      "div[role='region'] img[src^='blob:']"
    ]
  },
  {
    "id": "ridibooks.com",
    "matches": [
      "ridibooks.com"
    ],
    "imageSelectors": [
      "div[role='region'] img[data-index]",
      "#viewer img[data-index]",
      "img.wv-sio22q"
    ],
    "inValidSrcRegex": [
      "data:image/svg"
    ]
  },
  {
    "id": "www.sunday-webry.com",
    "matches": [
      "www.sunday-webry.com"
    ],
    "imageSelectors": [
      "canvas.page-image"
    ]
  },
  {
    "id": "ynjn",
    "matches": [
      "ynjn.jp"
    ],
    "imageSelectors": [
      ".swiper-slide canvas[data]"
    ]
  },
  {
    "id": "mangalove",
    "matches": [
      "mangalove.me"
    ],
    "imageSelectors": [
      ".imgWrap canvas[data]"
    ]
  },
  {
    "id": "t1.xtoon2.com",
    "matches": [
      "t1.xtoon2.com"
    ],
    "imageSelectors": [
      "img.lazy-read"
    ],
    "inValidSrcRegex": [
      "/bg_detail.png"
    ]
  },
  {
    "id": "t1.xtoon365.com",
    "matches": [
      "t1.xtoon365.com"
    ],
    "imageSelectors": [
      "img.lazy-read"
    ],
    "inValidSrcRegex": [
      "/bg_detail.png"
    ]
  },
  {
    "id": "read.amazon",
    "matches": [
      "read.amazon.com",
      "read.amazon.co.jp"
    ],
    "imageSelectors": [
      ".kg-full-page-img img"
    ]
  },
  {
    "id": "kencomics.com",
    "matches": [
      "kencomics.com"
    ],
    "imageSelectors": [
      ".comic-images-wrapper .image-container img"
    ]
  },
  {
    "id": "wmanhua",
    "matches": [
      "www.wmanhua.com"
    ],
    "imageSelectors": [
      "#comicContainer .images img.comic-image"
    ],
    "inValidSrcRegex": [
      "/resource/image/loading\\.svg(?:[?#]|$)"
    ]
  },
  {
    "id": "18mh",
    "matches": [
      "18mh.net"
    ],
    "imageSelectors": [
      "main[data-comic-info] > section > img"
    ],
    "inValidSrcRegex": [
      "/static/frontend/images/loading\\.svg(?:[?#]|$)"
    ]
  },
  {
    "id": "lezhinus-virtual-reader",
    "matches": [
      "www.lezhinus.com"
    ],
    "imageSelectors": [
      ".scroll-view [data-cut-index] > img[src^='blob:']:not(.imt-img)"
    ]
  },
  {
    "id": "comic-earthstar.com",
    "matches": [
      "comic-earthstar.com"
    ],
    "imageSelectors": [
      ".js-page-area canvas.page-image.js-page-image"
    ]
  },
  {
    "id": "skebetter",
    "matches": [
      "skebetter.com"
    ],
    "imageSelectors": [
      "main .list-item-article div.mt-3 > img[src^='http']"
    ]
  },
  {
    "id": "comic-store-viewer.pixiv.net",
    "matches": [
      "comic-store-viewer.pixiv.net"
    ],
    "imageSelectors": [
      "#renderer .currentScreen canvas:not(.imt-img)"
    ]
  },
  {
    "id": "webtoon.kakao.com",
    "matches": [
      "webtoon.kakao.com"
    ],
    "imageSelectors": [
      "main [data-index] img[src^='blob:']"
    ]
  },
  {
    "id": "v-comic",
    "matches": [
      "newmanhwa.com",
      "ex.fangliding.*",
      "fxfx302.com",
      "comic-meteor.jp",
      "omegascans.org",
      "klmanga.*",
      "readallcomics.com",
      "e-hentai.org",
      "exhentai.org",
      "nhentai.xxx",
      "globalcomix.com",
      "mangatoto.com",
      "batotoo.com",
      "mangatoto.net",
      "ranfren.neocities.org",
      "readmanga18.com",
      "manga18.club",
      "utoon.net",
      "nyxscans.com",
      "manhuapica.com",
      "m.ac.qq.com",
      "rawdevart.art",
      "manga-shinchan.com",
      "cn.twbzmg.com",
      "mangalib.org",
      "yaoimangaonline.com",
      "nhentaiyaoi.net",
      "www.orchisasia.org",
      "novelcrow.com",
      "www.comic-ryu.jp",
      "www.177picyy.com",
      "yymanhua.com",
      "www.antbyw.com",
      "www.ctccomic.com",
      "nyaa.fan",
      "www.mangago.me",
      "rinkocomics.com",
      "hanimeone.me",
      "roliascan.com",
      "novelpia.com",
      "manhwaraw18.com",
      "nhentai.to",
      "www.zerobywai.com",
      "toongod.cc",
      "kingofshojo.com",
      "weebcentral.com",
      "*.mrblue.com",
      "jumptoon-next.com",
      "www.mangasincensura.com",
      "lrr.tvc-16.science",
      "mangarawad.org",
      "mangarawad.blog",
      "mangarawad.buzz",
      "manga-park.com",
      "mangaflame.org",
      "manhwa404.com",
      "manhwahentai.io",
      "beehentai.com",
      "xmanga.org",
      "rokuhentai.com",
      "rawkuma.net",
      "florascans.net",
      "comic.mf-fleur.jp",
      "wfwf395.com",
      "wfwf399.com",
      "wfwf*.com",
      "wfwf*.net",
      "comic.echooee.cc",
      "newtoki*.net",
      "manatoki*.net",
      "manatoki*.com",
      "booktoki*.com",
      "toonkor*.com",
      "toonkor*.net",
      "blacktoon*.com",
      "jmana*.com",
      "copytoon*.com",
      "www.wn*.ru",
      "www.wn*.shop",
      "wn*.cc",
      "wn*.org",
      "18comic.*",
      "jmcomic*.*",
      "rawkuma.*",
      "mangaraw*.*",
      "nicomanga.*",
      "weloma*.*",
      "lovehug.*",
      "nhentai.*",
      "xbato.*",
      "comick.*",
      "mangakakalot.*",
      "manganato.*",
      "chapmanganato.*",
      "mangabuddy.*",
      "asuracomic.*",
      "copymanga.*",
      "mangacopy.*",
      "baozimh.*",
      "manhuagui.*",
      "komiic.com",
      "manhwaus.org",
      "manga18.me",
      "www.tichct.org",
      "manhuaplus.org",
      "www.manhuazhan.com",
      "momon-ga.com",
      "blossommanga.com",
      "w226.npdn.top",
      "www.hmttmh.com",
      "rawkuma.com",
      "komiku.com",
      "komiku.one",
      "manga18fx.cc",
      "rule34.xxx",
      "webtoonraw.com",
      "sololevelingfree.vip",
      "topreadmanga.com",
      "kissmanga.in",
      "revengeoftheiron-bloodedswordhound.one",
      "www.wn03.ru",
      "02.ikiru.wtf",
      "mangahub.ru",
      "ezmanga.org",
      "magustoon.org",
      "manhwa18.net",
      "violetscans.org",
      "www.publicdiplomacymagazine.com",
      "raw1001.net",
      "mkissa.to",
      "syosetu.si",
      "www.iqiyi.com",
      "mangarawjp.me",
      "cartoonporn.to",
      "e621.net",
      "jcomic.net",
      "tapas.io",
      "kagane.to",
      "soraraw.com",
      "qimanga.com",
      "gomuraw.biz",
      "atsu.moe",
      "webtoonscan.com",
      "www.zipcomic.com",
      "batcave.biz",
      "www.twbzmg.com",
      "demonicscans.org",
      "18comic.vip",
      "www.wn09.shop",
      "nyraxmanga.com",
      "tiamanhwa.net",
      "www.yinmh.com",
      "www.manhwas.men",
      "*.uzakichanmanga.com",
      "book18.fans",
      "mangayun.com",
      "rokaricomics.com",
      "www.zerobyw33.com",
      "violetmanga.com",
      "m.fanfox.net",
      "comics.8muses.com",
      "comicland.org",
      "mangahub.io"
    ],
    "imageSelectors": [
      "#reader figure img.is-loaded",
      "#img",
      ".image-view img",
      ".render .z_content img",
      ".z_content img",
      "center img.bgimglazy-load",
      "#i3 #img",
      "#sd img",
      "#readerContainer img",
      "#p2pReader [data-sentry-component='BouncyImage'] img",
      "div[name='image-item'] img",
      "img.page-img",
      "#viewer img",
      ".image_story img",
      ".read-content img",
      ".reading-content .page-break img",
      "figure img[src*=nyxscans]",
      "#chapter-images-id img",
      ".comic-pic",
      ".chapter-img img",
      ".tiup_body div p img",
      ".item__list-lists figure img",
      ".comic-contain div amp-img img",
      ".xo_ct img",
      ".page-break.no-gaps img",
      ".page-break img",
      ".swiper-slide img[class*='comic-img']",
      "#cp_img img",
      "#jameson_manhua img",
      "#jamesonreadtouch img",
      "img#cc-comic",
      ".chapter-img img.loaded",
      "#pic_container img[style='']",
      ".chapter-image.loaded",
      "#current-page-image",
      "#chapter-images-container .comic-image[src^=http]",
      ".comic-content img",
      "#image-container img",
      ".reading-content img",
      ".page-break > img",
      "#readerarea img",
      "[class*='flex-1 flex flex-col pb-4 cursor-pointer gap-4'] img",
      ".cc-imagewrapper img",
      "img.reader-image",
      ".page-chapter img",
      ".manga-image",
      ".chapter-image img",
      "img.site-reader__image[src]",
      "img.ts-main-image",
      "section[data-image-data] img",
      ".manga-content__image img",
      "img.comicImage",
      ".readImg img",
      "p.chapter>img.lazy",
      "#post-hentai img",
      "img[ng-img='true']",
      "#comicContain img",
      "#fit-to-screen > .flexi img",
      "#chapter_boxImages img.image-chapter",
      "div.page-break img.wp-manga-chapter-img",
      "div#img_list img",
      "[data-chapter-type='manga'] section[oncontextmenu] img",
      ".reader-viewer-scan img[src]",
      ".r-page-img[src*='jpg']",
      ".m18-reading img[src*=jpg]",
      "#readerarea img.ts-main-image",
      "img#fimg",
      "img.reader-page__img",
      "img#image",
      "img.content__img",
      ".blob-image-page img",
      ".swiper-horizontal-reader .swiper-slide img",
      ".r-page img",
      "[data-reader-page] img",
      ".viewer-canvas img",
      ".reader__item-wrap img",
      "img.imgholder",
      "#v-container img",
      "img.wp-manga-chapter-img",
      ".left .image img",
      "#chapter_imgs img",
      ".reader-page-wrap > img",
      ".vimg-area img",
      "#chapter-images img",
      "#mangareader img"
    ],
    "inValidSrcRegex": [
      "loading.gif",
      "load.gif",
      "preloader.gif",
      "ajax-loader.gif",
      "readerarea.svg",
      "image/gif",
      "/static/loading.gif",
      "/assets/img/sprite.png"
    ]
  },
  {
    "id": "booru-single-image",
    "matches": [
      "danbooru.donmai.us",
      "gelbooru.com",
      "safebooru.org",
      "yande.re",
      "konachan.com"
    ],
    "imageSelectors": [
      "img#image",
      ".image-container img",
      "#image-container img"
    ]
  }
];

function escapeRegex(str: string): string {
  return str.replace(/[.+?^$()|[\]\\{}]/g, "\\$&");
}

interface ParsedSitePattern {
  host: string;
  port: string | null;
  pathPattern: string | null;
}

/**
 * Split an authority string (`host`, `host:port`, `[::1]`, `[::1]:port`, `::1`)
 * without corrupting bare IPv6 literals.
 */
function splitHostAndPort(rawAuthority: string): { host: string; port: string | null } {
  const s = rawAuthority.trim().toLowerCase();
  if (!s) return { host: "", port: null };

  if (s.startsWith("[")) {
    const closeIdx = s.indexOf("]");
    if (closeIdx > 1) {
      const bare = s.slice(1, closeIdx);
      const rest = s.slice(closeIdx + 1);
      if (rest === "") return { host: bare, port: null };
      const portMatch = rest.match(/^:(\d+)$/);
      if (portMatch) return { host: bare, port: portMatch[1]! };
      return { host: s, port: null };
    }
    return { host: s, port: null };
  }

  const firstColon = s.indexOf(":");
  if (firstColon === -1) return { host: s, port: null };
  if (firstColon !== s.lastIndexOf(":")) {
    // Multiple colons -> bare IPv6 address (e.g. `::1`, `2001:db8::1`), never strip
    return { host: s, port: null };
  }
  const maybePort = s.slice(firstColon + 1);
  if (/^\d+$/.test(maybePort)) {
    return { host: s.slice(0, firstColon), port: maybePort };
  }
  return { host: s, port: null };
}

function parsePattern(raw: string): ParsedSitePattern {
  let s = raw.trim();
  if (!s) return { host: "", port: null, pathPattern: null };
  s = s.replace(/^https?:\/\//i, "");
  const qhIdx = s.search(/[?#]/);
  if (qhIdx !== -1) s = s.slice(0, qhIdx);

  const slashIdx = s.indexOf("/");
  let authority: string;
  let pathPattern: string | null = null;
  if (slashIdx !== -1) {
    authority = s.slice(0, slashIdx);
    const rawPath = s.slice(slashIdx);
    if (!/^\/+$/.test(rawPath)) {
      pathPattern = rawPath;
    }
  } else {
    authority = s;
  }

  // String-based split preserves explicit default ports like `http://example.com:80` / `https://example.com:443`
  const { host, port } = splitHostAndPort(authority);
  return { host, port, pathPattern };
}

function defaultPortForProtocol(protocol?: string): string | null {
  const p = (protocol || "").trim().toLowerCase();
  if (p === "http:" || p === "http") return "80";
  if (p === "https:" || p === "https") return "443";
  return null;
}

function matchHostnameOnly(host: string, patternHost: string): boolean {
  if (!host || !patternHost) return false;
  if (patternHost.includes("*")) {
    const regexStr = "^" + patternHost.split("*").map(escapeRegex).join(".*") + "$";
    return new RegExp(regexStr, "i").test(host);
  }
  return host === patternHost || host.endsWith("." + patternHost);
}

function pathMatchesPattern(pathname: string, pathPattern: string): boolean {
  const rawPath = (pathname || "/").trim() || "/";
  const normPath = rawPath.startsWith("/") ? rawPath : "/" + rawPath;
  const lowerPath = normPath.toLowerCase();
  const lowerPat = pathPattern.toLowerCase();

  if (lowerPat.includes("*")) {
    const regexStr = "^" + lowerPat.split("*").map(escapeRegex).join(".*") + "$";
    return new RegExp(regexStr, "i").test(lowerPath);
  }

  const trimmedPat =
    lowerPat.endsWith("/") && lowerPat.length > 1 ? lowerPat.slice(0, -1) : lowerPat;
  return lowerPath === trimmedPat || lowerPath.startsWith(trimmedPat + "/");
}

export interface MangaHostMatchOptions {
  host?: string;
  pathname?: string;
  protocol?: string;
}

export function hostMatchesPattern(
  hostname: string,
  rawPattern: string,
  opts?: MangaHostMatchOptions,
): boolean {
  const parsedPattern = parsePattern(rawPattern);
  if (!parsedPattern.host) return false;

  const targetAuthority = opts?.host?.trim() ? opts.host : hostname;
  const parsedTarget = splitHostAndPort(targetAuthority);
  const targetHost = parsedTarget.host || splitHostAndPort(hostname).host;
  if (!targetHost) return false;

  if (!matchHostnameOnly(targetHost, parsedPattern.host)) {
    return false;
  }

  if (parsedPattern.port !== null) {
    const effectiveTargetPort =
      parsedTarget.port ?? defaultPortForProtocol(opts?.protocol);
    if (effectiveTargetPort !== parsedPattern.port) {
      return false;
    }
  }

  if (parsedPattern.pathPattern !== null) {
    const pathname = opts?.pathname || "/";
    if (!pathMatchesPattern(pathname, parsedPattern.pathPattern)) {
      return false;
    }
  }

  return true;
}

export interface MangaSiteMatchResult {
  matched: boolean;
  excluded: boolean;
  source: "custom" | "builtin" | "none";
}

export function matchMangaHost(
  hostname: string,
  customSitesRaw = "",
  opts?: MangaHostMatchOptions,
): MangaSiteMatchResult {
  const host = hostname.trim().toLowerCase();
  if (!host) return { matched: false, excluded: false, source: "none" };

  const customIncludes: string[] = [];
  const customExcludes: string[] = [];

  for (const rawLine of String(customSitesRaw || "").split(/[\r\n,;]+/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    if (line.startsWith("-") || line.startsWith("!")) {
      const pat = line.slice(1).trim();
      if (pat) customExcludes.push(pat);
    } else {
      customIncludes.push(line);
    }
  }

  for (const pat of customExcludes) {
    if (hostMatchesPattern(host, pat, opts)) {
      return { matched: false, excluded: true, source: "none" };
    }
  }

  for (const pat of customIncludes) {
    if (hostMatchesPattern(host, pat, opts)) {
      return { matched: true, excluded: false, source: "custom" };
    }
  }

  for (const pat of BUILTIN_MANGA_DOMAINS) {
    if (hostMatchesPattern(host, pat)) {
      return { matched: true, excluded: false, source: "builtin" };
    }
  }

  return { matched: false, excluded: false, source: "none" };
}

/** Return all site-specific manga selector rules matching the given hostname (dedicated rules only when matched; falls back to `v-comic` catch-all only if no dedicated rule matched). */
export function getMangaSiteSelectorRules(
  hostname: string,
): MangaSiteSelectorRule[] {
  const host = hostname.trim().toLowerCase();
  if (!host) return [];
  const matched = MANGA_SITE_SELECTORS.filter((rule) =>
    rule.matches.some((pat) => hostMatchesPattern(host, pat)),
  );
  const dedicated = matched.filter((rule) => rule.id !== "v-comic");
  return dedicated.length > 0 ? dedicated : matched;
}

/** Check whether an image URL matches any invalid/placeholder regex for the matched site rules. */
export function isInvalidMangaImageSrc(
  src: string,
  rules: readonly MangaSiteSelectorRule[],
): boolean {
  const candidate = String(src || "").trim();
  if (!candidate) return true;
  for (const rule of rules) {
    if (!rule.inValidSrcRegex?.length) continue;
    for (const pat of rule.inValidSrcRegex) {
      try {
        if (new RegExp(pat, "i").test(candidate)) return true;
      } catch {
        // Ignore malformed regex patterns
      }
    }
  }
  return false;
}

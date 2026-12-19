export const dateModes = [
  { id: 'remote', label: '隔着手机' },
  { id: 'nearby', label: '在见面时' },
  { id: 'quick', label: '只有 10 分钟' },
] as const

export type DateMode = typeof dateModes[number]['id']

export const dateIdeas: Record<DateMode, { title: string; note: string }[]> = {
  remote: [
    { title: '交换一张声音明信片', note: '各录十秒此刻的声音。先让对方猜一猜，再讲讲你在哪里。' },
    { title: '隔空吃一次童年零食', note: '每人买一样小时候爱吃的零食。视频时拆开，交换一件小时候的小事。' },
    { title: '各选一首歌，拼成今晚的片尾', note: '一起按下播放键。听完说说，你给这一天的电影取什么名字。' },
  ],
  nearby: [
    { title: '跟着对方走一段陌生的路', note: '轮流选两个路口。每人拍下一样意外喜欢的东西，回家后交换照片。' },
    { title: '一起做一道谁都没做过的菜', note: '挑一个简单的食谱，一个人洗切，一个人掌勺，下次互换。' },
    { title: '回到第一次见面的地方', note: '各挑一个当时没说出口的细节。找个地方坐下，再交换各自记得的版本。' },
    { title: '各带一件有故事的小东西', note: '见面时各带一件随手能拿的小物，轮流说说它为什么让自己想起对方。' },
  ],
  quick: [
    { title: '相册里的十分钟', note: '各翻出一张有故事的旧照片。每人讲三分钟，再问对方一个你以前不知道的问题。' },
    { title: '给今天选一个值得庆祝的瞬间', note: '哪怕很小也可以。对方讲完后，追问一句最有意思的细节。' },
    { title: '给下次见面留一个小惊喜', note: '各想一个容易做到的小惊喜，只说需要留出的时间，把内容留到那天。' },
  ],
}

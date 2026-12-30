// Built-in Daily Commit references, used when the church has no visible readings.
export const LEGACY_READINGS = [
  ["Psalm 122:1", "This verse expresses joy in gathering to worship God."],
  ["Psalm 23:1", "God cares for his people as a shepherd cares for his sheep, so we can trust him to provide."],
  ["John 3:16", "God's love led him to give his Son, so that everyone who believes in him may have everlasting life."],
  ["Isaiah 41:10", "When we feel afraid, we can remember that God is with us and will strengthen and help us."],
  ["Proverbs 3:5", "We are invited to trust God completely, even when we cannot understand everything ourselves."],
  ["Philippians 4:13", "Christ gives us the strength to face every situation."],
  ["Psalm 46:1", "God is our safe place and our help, especially when trouble comes."],
  ["Romans 8:28", "God works for good in the lives of those who love him and are called according to his purpose."],
  ["Joshua 1:9", "We can be strong and courageous because God goes with us wherever we go."],
  ["Psalm 118:24", "Each day is a gift from God, and we can rejoice and be glad in it."],
  ["Matthew 5:16", "Our good actions can show others the light of God and lead them to glorify him."],
  ["Lamentations 3:22", "God's mercy and compassion keep us, and they never come to an end."],
  ["Isaiah 40:31", "Those who wait on the Lord receive new strength."],
  ["John 14:27", "Jesus gives his followers peace, so our hearts need not be troubled or afraid."],
  ["Psalm 119:105", "God's word guides us and shows us the way forward."],
  ["1 Thessalonians 5:16", "We are encouraged to keep rejoicing, because our joy rests in God."],
  ["Galatians 6:9", "We should keep doing good, because in time we will see the harvest if we do not give up."],
  ["Hebrews 11:1", "Faith gives us confidence in what we hope for and assurance of what we cannot yet see."],
  ["Psalm 34:8", "We are invited to experience God's goodness; those who trust in him are blessed."],
  ["Jeremiah 29:11", "God's plans for his people are plans of peace, giving them hope for the future."],
  ["Matthew 11:28", "Jesus invites everyone who is tired and burdened to come to him and find rest."],
  ["Romans 12:12", "We can rejoice in hope, remain patient in trouble, and continue in prayer."],
  ["1 Corinthians 13:4", "Love is patient and kind, and it is neither envious nor boastful."],
  ["Psalm 121:1", "Our help comes from the Lord, who made heaven and earth; this psalm begins by looking up for help."],
  ["2 Corinthians 5:7", "We live by trusting God, even when we cannot see everything ahead."],
  ["James 1:5", "If we need wisdom, we can ask God, who gives generously to everyone."],
  ["Psalm 100:4", "We come before God with thanksgiving and praise."],
  ["Colossians 3:14", "Above all, we should put on love, which binds everything together in unity."],
  ["Philippians 4:6", "Instead of being anxious, we can bring every concern to God in prayer with thanksgiving."],
  ["Numbers 6:24", "This blessing asks God to bless his people and keep them safe."],
];

const ADDITIONAL = `
Genesis 1:1|Genesis 1:27|Genesis 28:15|Genesis 50:20
Exodus 3:14|Exodus 14:14|Exodus 15:2|Exodus 20:12|Exodus 33:14|Exodus 34:6
Leviticus 19:18|Numbers 6:26|Numbers 23:19
Deuteronomy 6:5|Deuteronomy 31:6|Deuteronomy 31:8
Joshua 1:8|Joshua 24:15|Ruth 1:16|1 Samuel 2:2|1 Samuel 16:7
1 Chronicles 16:11|1 Chronicles 16:34|2 Chronicles 7:14|2 Chronicles 16:9|2 Chronicles 20:15
Nehemiah 8:10|Job 1:21|Job 19:25|Job 42:2
Psalm 1:2|Psalm 1:3|Psalm 4:8|Psalm 5:3|Psalm 8:1|Psalm 16:8|Psalm 16:11
Psalm 18:2|Psalm 19:1|Psalm 19:14|Psalm 20:7|Psalm 23:3|Psalm 23:4|Psalm 23:6
Psalm 24:1|Psalm 25:4|Psalm 27:1|Psalm 27:14|Psalm 28:7|Psalm 29:11|Psalm 30:5
Psalm 32:8|Psalm 33:4|Psalm 34:1|Psalm 34:18|Psalm 36:9|Psalm 37:4
Psalm 37:5|Psalm 40:1|Psalm 42:1|Psalm 42:11|Psalm 46:10|Psalm 51:10|Psalm 55:22
Psalm 56:3|Psalm 62:8|Psalm 63:1|Psalm 73:26
Psalm 84:11|Psalm 86:5|Psalm 90:12|Psalm 91:1|Psalm 91:2|Psalm 91:11
Psalm 100:1|Psalm 100:5|Psalm 103:1|Psalm 103:2|Psalm 103:8|Psalm 103:12|Psalm 107:1
Psalm 118:6|Psalm 119:11|Psalm 121:2
Psalm 127:1|Psalm 133:1|Psalm 136:1|Psalm 139:14
Psalm 139:23|Psalm 145:18|Psalm 147:3|Psalm 150:6
Proverbs 1:7|Proverbs 3:6|Proverbs 3:9|Proverbs 4:23|Proverbs 10:12|Proverbs 11:25|Proverbs 15:1
Proverbs 16:3|Proverbs 16:9|Proverbs 16:18|Proverbs 17:17|Proverbs 17:22
Proverbs 18:10|Proverbs 22:6|Proverbs 27:17|Proverbs 31:25
Ecclesiastes 3:1|Ecclesiastes 4:9|Ecclesiastes 12:13|Song of Solomon 8:7
Isaiah 6:8|Isaiah 9:6|Isaiah 12:2|Isaiah 25:8|Isaiah 26:3|Isaiah 30:15
Isaiah 41:13|Isaiah 43:1|Isaiah 43:2|Isaiah 43:19|Isaiah 46:4|Isaiah 53:5|Isaiah 54:10
Isaiah 55:8|Isaiah 55:11|Isaiah 58:11|Isaiah 60:1|Isaiah 61:1|Isaiah 64:8
Jeremiah 17:7|Jeremiah 31:3|Jeremiah 33:3|Lamentations 3:23|Lamentations 3:25
Ezekiel 11:19|Ezekiel 36:26|Daniel 2:20|Daniel 6:26|Hosea 6:3|Joel 2:25|Amos 5:24
Jonah 2:9|Micah 6:8|Micah 7:7|Nahum 1:7|Habakkuk 3:18|Zephaniah 3:17|Haggai 2:4
Zechariah 4:6|Malachi 3:6|Malachi 4:2
Matthew 1:23|Matthew 4:4|Matthew 4:19|Matthew 5:3|Matthew 5:6|Matthew 5:8|Matthew 5:9
Matthew 5:14|Matthew 5:44|Matthew 6:9|Matthew 6:14|Matthew 6:21|Matthew 6:33|Matthew 6:34
Matthew 7:7|Matthew 7:12|Matthew 9:37|Matthew 11:29|Matthew 11:30|Matthew 18:20
Matthew 19:26|Matthew 22:37|Matthew 22:39|Matthew 28:6|Matthew 28:19|Matthew 28:20
Mark 9:23|Mark 10:27|Mark 11:24|Mark 12:30|Luke 1:37|Luke 2:11|Luke 6:31|Luke 6:36
Luke 11:9|Luke 12:32|Luke 18:27|Luke 19:10
John 1:1|John 1:5|John 1:12|John 1:14|John 3:3|John 3:17|John 4:14|John 6:35|John 8:12
John 8:32|John 10:10|John 10:11|John 10:27|John 11:25|John 13:34|John 13:35|John 14:1
John 14:2|John 14:6|John 14:15|John 15:5|John 15:7|John 15:12|John 15:13|John 16:33
John 20:29|Acts 1:8|Acts 2:38|Acts 4:12|Acts 16:31|Acts 17:28|Acts 20:35
Romans 1:16|Romans 3:23|Romans 5:1|Romans 5:5|Romans 5:8|Romans 6:23|Romans 8:1
Romans 8:18|Romans 8:31|Romans 8:37|Romans 8:38|Romans 8:39|Romans 10:9|Romans 10:17
Romans 12:1|Romans 12:2|Romans 12:10|Romans 12:21|Romans 15:13
1 Corinthians 2:9|1 Corinthians 10:13|1 Corinthians 10:31|1 Corinthians 13:13
1 Corinthians 15:57|1 Corinthians 15:58|1 Corinthians 16:13|1 Corinthians 16:14
2 Corinthians 1:3|2 Corinthians 4:16|2 Corinthians 4:18|2 Corinthians 5:17|2 Corinthians 9:7
2 Corinthians 12:9|Galatians 2:20|Galatians 3:28|Galatians 5:1|Galatians 5:22|Galatians 5:23
Ephesians 2:8|Ephesians 2:10|Ephesians 3:20|Ephesians 4:2|Ephesians 4:32|Ephesians 6:10
Ephesians 6:11|Philippians 1:6|Philippians 1:21|Philippians 2:3|Philippians 2:5|Philippians 3:14
Philippians 4:4|Philippians 4:7|Philippians 4:8|Philippians 4:11|Philippians 4:19
Colossians 3:2|Colossians 3:12|Colossians 3:13|Colossians 3:15|Colossians 3:16|Colossians 3:23
1 Thessalonians 5:17|1 Thessalonians 5:18|2 Thessalonians 3:3|1 Timothy 4:12|1 Timothy 6:6
2 Timothy 1:7|2 Timothy 2:15|2 Timothy 3:16|2 Timothy 4:7|Titus 2:11|Hebrews 4:12
Hebrews 4:16|Hebrews 10:23|Hebrews 10:24|Hebrews 11:6|Hebrews 12:1|Hebrews 12:2
Hebrews 13:5|Hebrews 13:8|James 1:2|James 1:12|James 1:17|James 1:19|James 1:22
James 4:7|James 4:8|James 4:10|James 5:16|1 Peter 1:3|1 Peter 2:9|1 Peter 3:15
1 Peter 4:8|1 Peter 5:7|1 Peter 5:8|2 Peter 1:3|2 Peter 3:9|1 John 1:9|1 John 3:1
1 John 3:18|1 John 4:7|1 John 4:8|1 John 4:18|1 John 4:19|1 John 5:4|1 John 5:14
Jude 1:24|Revelation 1:8|Revelation 3:20|Revelation 21:4|Revelation 21:5|Revelation 22:13
Revelation 22:20
`.trim().split(/[|\n]/).map((value) => value.trim()).filter(Boolean);

export const BUILTIN_READINGS = [...LEGACY_READINGS.map(([reference]) => reference), ...ADDITIONAL];

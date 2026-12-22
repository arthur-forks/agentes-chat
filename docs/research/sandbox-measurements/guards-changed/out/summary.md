**what=all-app limit=2048 day=true app=wa-calm set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 1460 · lostTo {}×3 · p50 27.2 [27.1..27.3] · p99 29.1 [28.8..29.2] · most 436 [370..468] · by {}×3 · swapEnds {}×3 · starts 1 · copies 1

**what=all-app limit=2048 day=true app=inbox set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 4806 [4781..4810] · lostTo {}×3 · limited 2 [1..2] · p50 26.6 [26.5..26.8] · p99 44.4 [42.3..45.1] · most 498 [360..508] · swapCalls 1 [0..2] · swapP99 27.4 [2.9..27.4] (none in 1) · swapMost 27.4 [2.9..27.4] (none in 1) · by.replaced 3 [2..3] in 2 · swaps 2 [0..3] · swapEnds.replaced 3 [2..3] in 2 · ready 298 [210..298] (none in 1) · drained 321 [237..321] (none in 1) · both 473 [460..473] (none in 1) · starts 1 · awayTimes 2 [0..3] · awayMost 2.7 [1.7..2.7] (none in 1) · awaySum 4.4 [0..4.5] · copies 1 · by {}×1 in 1 · swapEnds {}×1 in 1

**what=all-app limit=2048 day=true app=page set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 4774 [4769..4809] · lostTo {}×3 · p50 27.1 [26.9..27.2] · p99 45.7 [44.4..46.4] · most 523 [329..527] · by.stopped 1 [1..2] · swapEnds {}×3 · starts 2 [2..3]

**what=all-app limit=2048 day=true app=steps set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 740 · lostTo {}×3 · p50 27.3 [27.2..27.3] · p99 29.5 [29.1..30.1] · most 240 [152..294] · by {}×2 in 2 · swapEnds {}×3 · starts 1 [1..2] · by.stopped 1 in 1

**what=all-app limit=2048 day=true app=sleeper set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 750 · lostTo {}×3 · p50 27.5 [27.4..27.5] · p99 94.3 [80.4..94.5] · most 152 [123..219] · by.stopped 11 [8..19] · swapEnds {}×3 · starts 27 [24..35]

**what=all-app limit=2048 day=true app=pictures fetched set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 28 [26..29] · lostTo {}×3 · p50 263 [254..276] · p99 475 [386..512] · most 475 [386..512] · swapCalls 0 [0..2] · swapP99 323 (none in 2) · swapMost 323 (none in 2)

**what=all-app limit=2048 day=true app=pictures sent in set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 28 [24..28] · lostTo {}×3 · limited 0 [0..1] · p50 258 [247..267] · p99 323 [316..343] · most 323 [316..343] · swapCalls 1 [0..6] · swapP99 293 [290..293] (none in 1) · swapMost 293 [290..293] (none in 1)

**what=all-app limit=2048 day=true app=a Step of 50 pages set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 16 · lostTo {}×3 · p50 439 [376..440] · p99 451 [398..457] · most 451 [398..457]

**what=all-app limit=2048 day=true app=ten Steps at once set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 20 · lostTo {}×3 · over1 10 · p50 1449 [1090..1450] · p99 1516 [1140..1523] · most 1516 [1140..1523]

**what=all limit=2048 day=true set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) held50 686 [661..688] · held99 850 [803..884] · endedBy {}×3 · lastTook {}×3 · large.asked 2 · large.ok 2 · large.waitP50 28.4 [16.8..42.7] · large.waitMost 28.4 [16.8..42.7] · large.took 4224 [3539..4296] · small.asked 1 · small.ok 1 · small.waitP50 27.6 [16.6..42.8] · small.waitMost 27.6 [16.6..42.8] · small.took 374 [290..385] · two.asked 2 · two.ok 2 · two.waitP50 4178 [3466..4192] · two.waitMost 4178 [3466..4192] · two.took 4123 [3442..4141] · top 1495 [1481..1573] · room 553 [475..567] · stops 12 [10..21] · lateMax 217 [106..239] · late99 0.2 [0.1..0.2] · tickMax 5.6 [4.8..23.9] · goneMost 30.5 [16.5..31.5]

**what=build limit=1024 wa=1 grow= when= builds=1 app=huge probe=true set=changed lastfix=true lastwait=true** (10) patience 25000 · running 7 · heldBefore 173 [173..175] · ok 1 · buildEnded ok×10 · waitFirst 57.5 [51.6..59.7] · waitLast 57.5 [51.6..59.7] · took 4550 [4441..4612] · all 4609 [4502..4673] · buildMost 784 [772..786] · innocentBy {}×10 · before.calls 30 · before.p50 47 [46.9..47.2] · before.p99 49.9 [49.7..50.2] · inLine.calls 1 · inLine.p50 48.2 [46.6..49.1] · inLine.p99 48.2 [46.6..49.1] · inBuild.calls 70 [69..71] · inBuild.p50 47.8 [47.7..47.9] · inBuild.p99 56.8 [51.9..69.8] · sleepLine.calls 1 · sleepLine.p50 29.6 [27.1..118] · sleepLine.p99 29.6 [27.1..118] · sleepBuild.calls 48 [47..48] · sleepBuild.over1 12 [11..12] · sleepBuild.over3 5 · sleepBuild.p50 157 [145..178] · sleepBuild.p99 4413 [4314..4505] · startWaits 5 [3..8] · startWaitMost 4308 [4212..4369] · top 895 [885..900] · room 131 [124..139] · stops 34 [33..35] · lateMax 11.3 [10.6..13.9] · late99 4.3 [1.4..11.4] · tickMax 1.7 [1.5..2.5] · goneMost 12.5 [8.9..26.9]

**what=build limit=1024 wa=1 grow= when= builds=1 app=huge set=changed lastfix=true lastwait=true** (10) patience 25000 · running 1 · heldBefore 79.8 [79.3..80] · ok 1 · buildEnded ok×10 · waitFirst 6 [1.1..47.9] · waitLast 6 [1.1..47.9] · took 4131 [4084..4242] · all 4138 [4092..4292] · buildMost 782 [773..785] · innocentBy {}×10 · before.calls 30 · before.p50 46.9 [46.8..47.4] · before.p99 50.1 [49.7..50.4] · inLine.calls 0 [0..1] · inLine.p50 50.1 [47..50.1] (none in 8) · inLine.p99 50.1 [47..50.1] (none in 8) · inBuild.calls 66 [64..67] · inBuild.p50 47.4 [47.3..47.6] · inBuild.p99 52.9 [50.9..55] · top 871 [859..880] · room 157 [144..165] · lateMax 11.3 [10.9..11.8] · late99 1.8 [0.5..3.7] · tickMax 0.5 [0.4..2.6]

**what=build limit=1024 wa=1 grow= when= builds=1 app=huge probe=true set=cap512 lastfix=true lastwait=true** (10) patience 25000 · running 7 · heldBefore 173 [173..174] · ok 1 · buildEnded ok×10 · waitFirst 54.5 [50.9..98.9] · waitLast 54.5 [50.9..98.9] · took 4568 [4502..4632] · all 4622 [4591..4686] · buildMost 783 [777..785] · innocentBy {}×10 · before.calls 30 · before.p50 47.1 [46.9..47.3] · before.p99 50.1 [49.9..50.6] · inLine.calls 1 [1..2] · inLine.p50 49 [47.5..66.3] · inLine.p99 49 [47.5..66.3] · inBuild.calls 71 [70..72] · inBuild.p50 47.7 [47.6..48.1] · inBuild.p99 57.4 [52.9..61.9] · sleepLine.calls 1 · sleepLine.p50 115 [27..143] · sleepLine.p99 115 [27..143] · sleepBuild.calls 48 · sleepBuild.over1 12 [11..12] · sleepBuild.over3 5 [4..6] · sleepBuild.p50 157 [114..164] · sleepBuild.p99 4461 [4393..4520] · startWaits 5 [3..9] · startWaitMost 4346 [4288..4415] · top 894 [883..899] · room 131 [126..141] · stops 35 [34..36] · lateMax 11.2 [10.8..14.3] · late99 4.3 [1.6..7.9] · tickMax 1.8 [1.5..3.3] · goneMost 13.7 [9.5..23.1]

**what=build limit=1024 wa=1 grow=fast when=heavy builds=1 app=huge set=changed lastfix=true lastwait=true floor=true** (10) patience 25000 · running 1 · heldBefore 79.7 [79.3..80.1] · ok 1 · buildEnded ok×10 · waitFirst 7.7 [2.4..9.3] · waitLast 7.7 [2.4..9.3] · took 4224 [4172..4256] · all 4233 [4183..4267] · buildMost 782 [771..782] · grower watch×10 · growerMb 429 [385..445] · innocentBy {}×10 · before.calls 30 · before.p50 47 [46.8..47.3] · before.p99 50 [49.7..50.8] · inLine.calls 0 [0..1] · inLine.p50 48.4 (none in 9) · inLine.p99 48.4 (none in 9) · inBuild.calls 67 [66..67] · inBuild.p50 47.4 [47.4..47.6] · inBuild.p99 55.4 [51.1..60.3] · top 876 [857..880] · room 151 [144..167] · lateMax 11.2 [10.6..12.6] · late99 2.4 [0.6..9.6] · tickMax 1.4 [1.3..3.1] · goneMost 37.7 [30..42.5]

**what=build limit=1024 wa=1 grow=slow when=start builds=1 app=huge set=changed lastfix=true lastwait=true floor=true** (10) patience 25000 · running 1 · heldBefore 79.6 [79.3..81.6] · ok 1 · buildEnded ok×10 · waitFirst 8.8 [3..11.5] · waitLast 8.8 [3..11.5] · took 4208 [4171..4372] · all 4216 [4178..4383] · buildMost 784 [771..785] · grower watch×10 · growerMb 398 [392..399] · innocentBy {}×10 · before.calls 30 · before.p50 46.9 [46.8..47.5] · before.p99 50 [49.6..50.5] · inLine.calls 0 [0..1] · inLine.p50 51.2 (none in 9) · inLine.p99 51.2 (none in 9) · inBuild.calls 67 [66..68] · inBuild.p50 47.4 [47.3..47.7] · inBuild.p99 55.8 [52.1..62.9] · top 874 [865..881] · room 150 [143..159] · lateMax 11.2 [10.6..11.6] · late99 1.3 [0.5..3.9] · tickMax 1.5 [1.1..3.9] · goneMost 40.7 [30.3..54.2]

**what=build limit=1024 wa=1 grow=slow when=heavy builds=1 app=huge set=changed lastfix=true lastwait=true floor=true** (10) patience 25000 · running 1 · heldBefore 79.7 [79.1..79.9] · ok 1 · buildEnded ok×10 · waitFirst 6.1 [0.3..8.5] · waitLast 6.1 [0.3..8.5] · took 4202 [4168..4267] · all 4212 [4177..4274] · buildMost 783 [775..785] · grower last×10 · growerMb 350 [343..365] · innocentBy {}×10 · before.calls 30 · before.p50 47 [46.9..47.3] · before.p99 50.1 [49.9..50.4] · inBuild.calls 66 [66..67] · inBuild.p50 47.4 [47.4..47.8] · inBuild.p99 53.6 [51.4..57.9] · top 872 [862..879] · room 154 [145..162] · lateMax 11 [10.7..11.3] · late99 3.3 [0.4..7.7] · tickMax 2.2 [1.2..3.8] · goneMost 28.5 [21.5..33.5]

**what=build limit=1024 grow=slow when=start builds=1 app=huge set=changed lastfix=true lastwait=true floor=true** (10) patience 25000 · heldBefore 8.2 [7.6..8.5] · ok 1 · buildEnded ok×10 · waitFirst 48.7 [0.3..49.2] · waitLast 48.7 [0.3..49.2] · took 4221 [4109..4233] · all 4237 [4111..4280] · buildMost 775 [770..785] · grower watch×10 · growerMb 398 [386..399] · innocentBy {}×10 · top 798 [789..812] · room 226 [212..235] · lateMax 2.7 [1.2..5.9] · late99 1.2 [0.4..2.2] · tickMax 1.9 [1.3..4.6] · goneMost 36 [26.5..43.2]

**what=build limit=1024 idle=1 grow= when= builds=2 app=huge probe=true set=changed lastfix=true lastwait=true floor=true** (10) patience 25000 · running 34 · heldBefore 516 [516..517] · ok 2 · buildEnded ok + ok×10 · waitFirst 70.7 [56.3..83.3] · waitLast 4569 [4427..4618] · took 4466 [4365..4572] · all 8990 [8793..9150] · buildMost 784 [782..785] · innocentBy {}×10 · sleepLine.calls 1 [1..2] · sleepLine.p50 39 [28.7..175] · sleepLine.p99 39 [28.7..175] · sleepBuild.calls 90 [89..93] · sleepBuild.p50 95.4 [93.3..96.7] · sleepBuild.p99 194 [161..233] · startWaits 0 [0..2] · startWaitMost 102 [102..102] (none in 7) · top 898 [885..907] · room 128 [117..139] · stops 86 [78..91] · lateMax 6.8 [2.8..12.8] · late99 2.1 [1.2..3.7] · tickMax 5.3 [3.1..13.1] · goneMost 23 [21.4..27.6]

**what=all-app limit=2048 app=wa-calm set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 1459 [1459..1460] · lostTo {}×3 · p50 27.1 [27.1..27.4] · p99 35 [34.9..35.7] · most 510 [438..614] · by {}×3 · swapEnds {}×3 · starts 1 · copies 1

**what=all-app limit=2048 app=wa-busy set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 64168 [60547..66017] · lostTo {}×3 · over1 0 [0..1] · p50 15.7 [14.6..16.1] · p99 514 [472..530] · most 984 [874..1012] · swapCalls 438 [394..457] · swapP99 469 [458..516] · swapMost 506 [479..689] · by.replaced 21 [17..21] · swaps 21 [17..21] · swapEnds.replaced 21 [17..21] · ready 524 [474..581] · drained 715 [627..926] · both 459 [455..476] · starts 1 · awayTimes 21 [17..21] · awayMost 30.9 [7.9..186] · awaySum 96.8 [55..247] · copies 1

**what=all-app limit=2048 app=large set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 91021 [84772..94908] · lostTo {}×3 · p50 13.5 [12.7..14.3] · p99 283 [244..307] · most 695 [654..738] · swapCalls 402 [136..432] · swapP99 359 [297..377] · swapMost 408 [380..449] · by.replaced 14 [4..14] · by.stopped 5 [2..7] · swaps 15 [4..15] · swapEnds.replaced 14 [4..14] · swapEnds.stopped 1 in 2 · ready 470 [402..515] · drained 644 [453..774] · both 493 [475..502] · starts 5 [2..8]

**what=all-app limit=2048 app=bare set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 88113 [81375..91684] · lostTo {}×3 · p50 13.8 [13.4..14.7] · p99 257 [246..290] · most 519 [407..562] · by {}×2 in 2 · swapEnds {}×3 · starts 1 [1..3] · by.stopped 2 in 1

**what=all-app limit=2048 app=sleeper set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 9975 [9974..9980] · lostTo {}×3 · p50 27.4 [27.3..27.7] · p99 143 [117..148] · most 333 [290..386] · by.stopped 890 [722..975] · swapEnds {}×3 · starts 922 [754..1007] · waited 1 · waitedMost 151 [101..253]

**what=all-app limit=2048 app=grower set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 9 · lost 9 · lostTo.watch 2 · lostTo.V8 7 · lostServer 12 [10..15] · ended 9 · by.watch 2 · by.V8 7 · endMb 434 [404..439] · swapEnds {}×3 · starts 9

**what=all limit=2048 set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) held50 1170 [1160..1175] · held99 1706 [1561..1711] · lostCallers 9 · lostServer 12 [10..15] · endedBy.watch 2 · endedBy.V8 7 · lastTook {}×3 · large.asked 8 · large.ok 8 · large.waitP50 64.5 [59.9..71.3] · large.waitMost 74.8 [66.9..112] · large.took 5153 [3309..5184] · small.asked 8 · small.ok 8 · small.waitP50 66 [61.2..72.2] · small.waitMost 68.1 [65.9..75] · small.took 455 [323..469] · two.asked 16 · two.ok 16 · two.waitP50 4964 [3224..5062] · two.waitMost 5415 [3522..5810] · two.took 5144 [3328..5168] · top 1927 [1921..1930] · room 121 [118..127] · stops 894 [727..982] · settled 3 [2..3] · lateMax 32.6 [25.3..37] · late99 1.6 [1.3..1.9] · tickMax 36.2 [14.5..41.7] · goneMost 56.3 [54.7..59.9]

**what=replace app=wa work=keeps keep=200 listener=true set=changed at=300 settle=true secs=240 limit=6000** (5) rss50 366 [365..366] · rssMost 384 [383..384] · heldMost 327 [326..328] · calls 16782 [16726..16845] · lostTo {}×5 · p50 6.4 [6.2..6.6] · p99 10.6 [10.2..11] · most 822 [801..838] · ended 2 · by.watch 2 · endMb 384 [384..385] · swapEnds {}×5 · starts 3 · awayTimes 2 · awayMost 249 [237..262] · awaySum 491 [462..523] · copies 1 · top 327 [326..328] · room 5673 [5672..5674] · settled 1 · lateMax 11.3 [10.5..11.9] · late99 0.1 [0.1..0.1] · tickMax 1 [1..1.1] · goneMost 28.4 [25.8..30.5]

**what=replace app=g12-ascii work=keeps keep=200 set=changed at=300 settle=true secs=240 limit=6000** (5) rss50 366 [364..366] · rssMost 384 [384..384] · heldMost 335 [333..341] · calls 16712 [16680..16740] · lostTo {}×5 · p50 6.4 [6.4..6.6] · p99 10.5 [10.1..11] · most 835 [827..867] · ended 3 · by.watch 3 · endMb 384 [384..384] · swapEnds {}×5 · starts 4 · top 335 [333..341] · room 5665 [5659..5667] · settled 1 · lateMax 15.5 [14..30.6] · late99 0.1 [0.1..0.1] · tickMax 1.1 [1..1.1] · goneMost 31.1 [27.7..34.3]

**what=replace app=bare work=keeps keep=240 set=changed at=300 settle=true secs=240 limit=6000** (5) rss50 369 [368..371] · rssMost 384 [384..384] · heldMost 337 [334..338] · calls 16720 [16660..16736] · lost 0 [0..4] · lostTo {}×4 in 4 · p50 6.3 [6.3..6.5] · p99 9.8 [9.5..10.1] · most 748 [736..793] · lostServer 0 [0..4] · ended 4 · by.watch 4 · endMb 384 [384..384] · swapEnds {}×5 · starts 5 · top 337 [334..338] · room 5663 [5662..5666] · settled 1 · lateMax 9.2 [8.5..16.4] · late99 0.1 [0.1..0.1] · tickMax 1.1 [1..1.1] · goneMost 29.4 [26..32.2] · lostTo.watch 4 in 1

**what=replace app=wa work=churn listener=true set=changed at=300 settle=true secs=120 limit=6000** (5) rss50 330 [330..333] · rssMost 358 [356..363] · heldMost 309 [307..314] · calls 40017 [39032..41440] · lostTo {}×5 · p50 22.7 [21.8..23.3] · p99 41.9 [41.4..42.3] · most 68.2 [66.8..78.3] · by {}×5 · swapEnds {}×5 · starts 1 · copies 1 · top 309 [307..314] · room 5691 [5686..5693] · settled 1 · lateMax 10.6 [9.6..13.2] · late99 0.6 [0.4..0.7] · tickMax 1.6 [1.2..3.8]

**what=all-app limit=1024 day=true solo=true app=inbox set=cap512 at=400 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 4815 [4802..4821] · lostTo {}×3 · limited 3 [2..3] · p50 26.5 [26..26.7] · p99 41.9 [41.3..42.6] · most 268 [264..320] · by {}×3 · swapEnds {}×3 · starts 1 · copies 1

**what=all-app limit=1024 day=true solo=true app=page set=cap512 at=400 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 4749 [4725..4751] · lostTo {}×3 · p50 27.1 [26.9..27.3] · p99 278 [235..293] · most 458 [334..536] · by.stopped 352 [294..380] · swapEnds {}×3 · starts 352 [295..380] · waited 2 [0..3] · waitedMost 251 [251..251] (none in 1)

**what=all-app limit=1024 day=true solo=true app=steps set=cap512 at=400 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 739 · lostTo {}×3 · p50 27.3 [27.2..27.4] · p99 83 [75.3..87.6] · most 123 [118..313] · by.stopped 46 [42..48] · swapEnds {}×3 · starts 47 [43..49]

**what=all-app limit=1024 day=true solo=true app=sleeper set=cap512 at=400 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 750 · lostTo {}×3 · p50 80.7 [74.6..83.2] · p99 109 [82.5..120] · most 224 [182..336] · by.stopped 708 [701..729] · swapEnds {}×3 · starts 711 [704..733] · waited 2 [1..3] · waitedMost 151 [101..252]

**what=all-app limit=1024 day=true solo=true app=pictures fetched set=cap512 at=400 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 28 [27..29] · lostTo {}×3 · p50 264 [264..276] · p99 423 [392..448] · most 423 [392..448]

**what=all-app limit=1024 day=true solo=true app=pictures sent in set=cap512 at=400 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 28 [24..28] · lostTo {}×3 · limited 0 [0..1] · p50 254 [252..260] · p99 326 [320..337] · most 326 [320..337]

**what=all-app limit=1024 day=true solo=true app=a Step of 50 pages set=cap512 at=400 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 16 · lostTo {}×3 · p50 421 [392..426] · p99 430 [411..461] · most 430 [411..461]

**what=all-app limit=1024 day=true solo=true app=ten Steps at once set=cap512 at=400 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 20 · lostTo {}×3 · over1 20 · p50 1302 [1197..1376] · p99 1331 [1223..1413] · most 1331 [1223..1413]

**what=all limit=1024 day=true solo=true set=cap512 at=400 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) held50 408 [406..409] · held99 423 [423..424] · endedBy {}×3 · lastTook {}×3 · large.asked 2 · large.waitP50 300000 [300000..300000] · large.waitMost 300000 [300000..300000] · small.asked 1 · small.waitP50 300000 [300000..300000] · small.waitMost 300000 [300000..300000] · two.asked 2 · two.waitP50 300000 [300000..300000] · two.waitMost 300000 [300000..300000] · buildsEnded gave up,gave up,gave up,gave up,gave up×3 · top 512 [484..553] · room 512 [471..540] · stops 1101 [1044..1155] · lateMax 134 [121..200] · late99 0.1 [0.1..0.1] · tickMax 3.6 [3.3..3.9] · goneMost 17.1 [16.2..23.7]

**what=all-app limit=1024 day=true solo=true app=inbox set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 4771 [4753..4777] · lostTo {}×3 · limited 3 [2..3] · p50 26.8 [26.7..26.9] · p99 43.6 [42.6..44] · most 363 [295..419] · swapCalls 1 [0..2] · swapP99 35.3 [27.9..35.3] (none in 1) · swapMost 35.3 [27.9..35.3] (none in 1) · by.replaced 1 [1..2] · swaps 1 [1..2] · swapEnds.replaced 1 [1..2] · ready 300 [217..308] · drained 311 [250..313] · both 448 [432..471] · noRoom 2 [0..9] · starts 1 · awayTimes 1 [1..2] · awayMost 1.4 [1.3..2.1] · awaySum 2.1 [1.4..2.4] · copies 1

**what=all-app limit=1024 day=true solo=true app=page set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 4784 [4780..4804] · lostTo {}×3 · p50 27.2 [27.1..27.2] · p99 322 [259..324] · most 565 [430..567] · by.stopped 53 [51..61] · swapEnds {}×3 · starts 53 [52..62] · waited 1 [0..2] · waitedMost 301 [251..301] (none in 1)

**what=all-app limit=1024 day=true solo=true app=steps set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 740 · lostTo {}×3 · p50 27.3 [27.2..27.4] · p99 88.8 [80.3..92.1] · most 356 [213..406] · by.stopped 5 [5..6] · swapEnds {}×3 · starts 6 [6..7]

**what=all-app limit=1024 day=true solo=true app=sleeper set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 750 · lostTo {}×3 · p50 27.9 [27.9..28.2] · p99 97.3 [93.5..104] · most 144 [135..294] · by.stopped 296 [278..298] · swapEnds {}×3 · starts 308 [289..310] · waited 0 [0..2] · waitedMost 201 (none in 2)

**what=all-app limit=1024 day=true solo=true app=pictures fetched set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 27 [26..28] · lostTo {}×3 · p50 275 [270..291] · p99 470 [402..494] · most 470 [402..494]

**what=all-app limit=1024 day=true solo=true app=pictures sent in set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 24 [23..25] · lostTo {}×3 · limited 1 [0..1] · p50 263 [250..265] · p99 326 [323..350] · most 326 [323..350] · swapCalls 0 [0..3] · swapP99 305 (none in 2) · swapMost 305 (none in 2)

**what=all-app limit=1024 day=true solo=true app=a Step of 50 pages set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 16 · lostTo {}×3 · p50 438 [402..452] · p99 488 [430..503] · most 488 [430..503]

**what=all-app limit=1024 day=true solo=true app=ten Steps at once set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) calls 20 · lostTo {}×3 · over1 20 · p50 1561 [1364..1628] · p99 1598 [1391..1661] · most 1598 [1391..1661]

**what=all limit=1024 day=true solo=true set=changed at=300 lastfix=true lastwait=true floor=true settle=true minutes=25** (3) held50 500 [498..502] · held99 523 [523..523] · endedBy {}×3 · lastTook {}×3 · large.asked 2 · large.waitP50 300000 [300000..300000] · large.waitMost 300000 [300000..300000] · small.asked 1 · small.waitP50 300000 [300000..300000] · small.waitMost 300000 [300000..300000] · two.asked 2 · two.waitP50 300000 [300000..300000] · two.waitMost 300000 [300000..300000] · buildsEnded gave up,gave up,gave up,gave up,gave up×3 · top 597 [567..611] · room 427 [413..457] · stops 354 [337..362] · lateMax 179 [136..194] · late99 0.2 [0.2..0.3] · tickMax 5.3 [4.4..5.5] · goneMost 23.7 [14.1..26.1]

**what=all-app limit=1024 day=true solo=true app=inbox set=changed at=300 minutes=25** (3) calls 4782 [4745..4806] · lostTo {}×3 · limited 2 [2..4] · p50 26.7 [26.4..27] · p99 42.2 [41.6..45.3] · most 358 [304..387] · swapCalls 1 [1..2] · swapP99 25 [19.7..27.5] · swapMost 25 [19.7..27.5] · by.replaced 1 [1..2] · swaps 1 [1..2] · swapEnds.replaced 1 [1..2] · ready 246 [232..299] · drained 254 [253..304] · both 455 [428..467] · noRoom 2 [1..3] · starts 1 · awayTimes 1 · awayMost 1.3 [1.1..1.5] · awaySum 1.5 [1.1..16471] · copies 1

**what=all-app limit=1024 day=true solo=true app=page set=changed at=300 minutes=25** (3) calls 4772 [4718..4832] · lostTo {}×3 · p50 27.1 [26.9..27.3] · p99 286 [276..347] · most 421 [369..427] · by.stopped 77 [58..77] · swapEnds {}×3 · starts 77 [58..77] · waited 0 [0..2] · waitedMost 151 (none in 2)

**what=all-app limit=1024 day=true solo=true app=steps set=changed at=300 minutes=25** (3) calls 740 · lostTo {}×3 · p50 27.3 [26.9..27.5] · p99 81.2 [81.1..93.9] · most 273 [239..339] · by.stopped 6 [6..8] · swapEnds {}×3 · starts 7 [7..9]

**what=all-app limit=1024 day=true solo=true app=sleeper set=changed at=300 minutes=25** (3) calls 750 · lostTo {}×3 · p50 27.8 [27.4..28.3] · p99 91.1 [88.3..108] · most 298 [141..331] · by.stopped 303 [274..306] · swapEnds {}×3 · starts 307 [285..316] · waited 1 [0..2] · waitedMost 251 [201..251] (none in 1)

**what=all-app limit=1024 day=true solo=true app=pictures fetched set=changed at=300 minutes=25** (3) calls 28 [26..28] · lostTo {}×3 · p50 265 [253..275] · p99 458 [436..489] · most 458 [436..489] · swapCalls 0 [0..3] · swapP99 313 (none in 2) · swapMost 313 (none in 2)

**what=all-app limit=1024 day=true solo=true app=pictures sent in set=changed at=300 minutes=25** (3) calls 28 [24..28] · lostTo {}×3 · p50 254 [247..276] · p99 310 [308..358] · most 310 [308..358] · swapCalls 0 [0..3] · swapP99 293 (none in 2) · swapMost 293 (none in 2)

**what=all-app limit=1024 day=true solo=true app=a Step of 50 pages set=changed at=300 minutes=25** (3) calls 16 · lostTo {}×3 · p50 418 [400..465] · p99 448 [440..519] · most 448 [440..519]

**what=all-app limit=1024 day=true solo=true app=ten Steps at once set=changed at=300 minutes=25** (3) calls 20 · lostTo {}×3 · over1 20 · p50 1273 [1235..1552] · p99 1307 [1291..1617] · most 1307 [1291..1617]

**what=all limit=1024 day=true solo=true set=changed at=300 minutes=25** (3) held50 502 [501..503] · held99 523 [523..524] · endedBy {}×3 · lastTook {}×3 · large.asked 2 · large.waitP50 300000 [300000..300000] · large.waitMost 300000 [300000..300000] · small.asked 1 · small.waitP50 300000 [300000..300000] · small.waitMost 300000 [300000..300000] · two.asked 2 · two.waitP50 300000 [300000..300000] · two.waitMost 300000 [300000..300000] · buildsEnded gave up,gave up,gave up,gave up,gave up×3 · top 588 [582..595] · room 436 [429..442] · stops 388 [338..389] · lateMax 187 [172..191] · late99 0.1 [0.1..0.2] · tickMax 4.6 [4.5..4.9] · goneMost 24.6 [19.1..32.4]

**what=replace app=wa work=mixed listener=true set=changed at=300 secs=240 limit=6000 arm64** (5) rss50 263 [260..269] · rssMost 301 [299..306] · heldMost 321 [320..338] · calls 11589 [11333..11942] · lostTo {}×5 · p50 14.4 [13.5..15.4] · p99 466 [410..488] · most 524 [474..558] · swapCalls 45 [25..52] · swapP99 415 [404..447] · swapMost 415 [404..447] · by.replaced 2 [1..2] · swaps 2 [1..2] · swapEnds.replaced 2 [1..2] · ready 243 [235..254] · drained 570 [332..619] · both 441 [436..454] · starts 1 · awayTimes 2 [1..2] · awayMost 2.1 [1.8..5.4] · awaySum 3.2 [2.1..6.8] · copies 1 · top 321 [320..338] · room 5679 [5662..5680] · lateMax 11.1 [10.5..11.5] · late99 0.4 [0.4..0.5] · tickMax 5.3 [5.1..6.4] · goneMost 25.6 [25.4..28.9]

**what=full limit=1024 mix=wafull grow=two set=changed arm64** (5) before 6.7 [6.2..6.9] · ceiling 524 · apps 8 · waApps 8 · heldBefore 567 [566..568] · refusedAt 6 · growersEnded ["watch","last"]×4, ["last","watch"]×1 · growerMb 424 [392..424] · innocentBy {}×5 · byLast 1 · lostTo {}×5 · calls 555 [554..555] · p99 48.9 [48.4..49.2] · growP99 49.3 [48.9..49.9] · ms 247 [225..252] · top 851 [791..856] · room 173 [168..233] · lateMax 11.9 [11..13] · late99 0.9 [0.5..1.6] · tickMax 1.4 [1.3..1.5] · goneMost 26.2 [24.8..27.5]

**what=full limit=1024 mix=wafull grow=two set=cap512 arm64** (5) before 6.3 [6.2..6.9] · ceiling 424 · apps 6 · waApps 6 · heldBefore 428 [427..428] · refusedAt 4 · growersEnded ["last","last"]×5 · growerMb 503 [474..505] · innocentBy {}×5 · byLast 2 · lostTo {}×5 · calls 374 [372..376] · p99 48.7 [48.5..48.9] · growP99 49.2 [48.5..51.4] · ms 303 [295..315] · top 730 [713..814] · room 294 [210..311] · lateMax 11 [10.4..11.8] · late99 0.7 [0.5..1.2] · tickMax 1.4 [1.3..4] · goneMost 32.5 [30.9..34.7]

**what=full limit=2048 mix=wafull grow=two set=changed arm64** (5) before 6.4 [6..7.3] · ceiling 1536 · apps 22 · waApps 22 · heldBefore 1561 [1556..1567] · refusedAt 20 · growersEnded ["watch","last"]×3, ["last","watch"]×2 · growerMb 442 [425..459] · innocentBy {}×5 · byLast 1 · lostTo {}×5 · calls 1852 [1841..1860] · p99 50.3 [50..51.2] · growP99 50.5 [50.3..52.3] · ms 274 [256..280] · top 1854 [1851..1922] · room 194 [126..197] · lateMax 10.9 [10.5..11.4] · late99 0.5 [0.1..2.2] · tickMax 1.9 [1.6..4.5] · goneMost 29.7 [27.5..32.1]

**what=ascii name=string, BMP** (1) as {"v":"São Paulo – 你好"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=string, emoji** (1) as {"v":"👍🏽 ok"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=string, emoji by length and code point** (1) as {"v":[2,128077]}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=string, U+2028** (1) as {"v":"a b"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=string, a backslash before the letter** (1) as {"v":"aéb"}×1 · plain DIFFERS: {"v":"a\\u00e9b"}×1 · heed same×1 · built same×1

**what=ascii name=string, two backslashes before it** (1) as {"v":"a\\éb"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=template** (1) as {"v":"olá 2 ção 👍"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=template, a backslash before the letter** (1) as {"v":"aéb"}×1 · plain DIFFERS: {"v":"a\\u00e9b"}×1 · heed same×1 · built same×1

**what=ascii name=tagged template, cooked** (1) as {"v":"ção"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=String.raw** (1) as {"v":"ção"}×1 · plain DIFFERS: {"v":"\\u00e7\\u00e3o"}×1 · heed DIFFERS: {"v":"\\u00e7\\u00e3o"}×1 · built DIFFERS: {"v":"\\u00e7\\u00e3o"}×1

**what=ascii name=a tag that reads .raw** (1) as {"v":1}×1 · plain DIFFERS: {"v":6}×1 · heed DIFFERS: {"v":6}×1 · built DIFFERS: {"v":6}×1

**what=ascii name=regex** (1) as {"v":["acão",true]}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex, a class** (1) as {"v":"a--b"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex, a range** (1) as {"v":1}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex with i** (1) as {"v":true}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex, emoji without u** (1) as {"v":true}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex, emoji class without u** (1) as {"v":"--"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex, emoji with u** (1) as {"v":"a-b"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex, emoji class with u** (1) as {"v":"--"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex, emoji range with u** (1) as {"v":true}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex, emoji with v** (1) as {"v":true}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex, a backslash before the letter** (1) as {"v":true}×1 · plain DIFFERS: {"v":false}×1 · heed same×1 · built same×1

**what=ascii name=regex, .source** (1) as {"v":"é"}×1 · plain DIFFERS: {"v":"\\u00e9"}×1 · heed DIFFERS: {"v":"\\u00e9"}×1 · built DIFFERS: {"v":"\\u00e9"}×1

**what=ascii name=regex, a group's name** (1) as {"v":"x"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=regex, a group's name with u** (1) as {"v":"x"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=identifier** (1) as {"v":3}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=identifier, a property** (1) as {"v":3}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=identifier outside the BMP** (1) as {"v":3}×1 · plain DIFFERS: no start: SyntaxError: Invalid or unexpected token×1 · heed DIFFERS: no start: SyntaxError: Invalid or unexpected token×1 · built DIFFERS: no start: SyntaxError: Invalid or unexpected token×1

**what=ascii name=class and private names** (1) as {"v":"4Ação"}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=object keys, order** (1) as {"v":["é","a","ç"]}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=a function's own text** (1) as {"v":"function é() { return 1; }"}×1 · plain DIFFERS: {"v":"function \\u00e9() { return 1; }"}×1 · heed DIFFERS: {"v":"function \\u00e9() { return 1; }"}×1 · built DIFFERS: {"v":"function \\u00e9() {\n  return 1;\n}"}×1

**what=ascii name=a comment** (1) as {"v":1}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii name=a space that is not ASCII between tokens** (1) as {"v":3}×1 · plain DIFFERS: no start: SyntaxError: Invalid or unexpected token×1 · heed DIFFERS: no start: SyntaxError: Invalid or unexpected token×1 · built same×1

**what=ascii name=JSON inside a string** (1) as {"v":{"é":"ç"}}×1 · plain same×1 · heed same×1 · built same×1

**what=ascii-bundle bundle=wa** (1) places 16 · sameAsPlain true×1 · sameAsHeed true×1 · bytes 5798395 · bytesAscii 5798447 · where ["ring.fromCharCode(a) : \"�\"; ","ring.fromCharCode(s) : \"�\"; "," |×1

**what=ascii-bundle bundle=g12** (1) places 6 · sameAsPlain true×1 · sameAsHeed true×1 · bytes 12579239 · bytesAscii 12579261 · where ["ob. MIT License. Jimmy Wärting <","ll. MIT License. Jimmy Wärting <"×1

**what=ascii-all** (1) cases 34 · differs 20

**what=build limit=1024 grow=fast when=start builds=1 app=huge set=changed** (5) patience 25000 · heldBefore 8 [7.9..8.3] · ok 1 · buildEnded ok×5 · waitFirst 0.3 [0.2..49] · waitLast 0.3 [0.2..49] · took 3421 [3147..3652] · all 3472 [3148..3654] · buildMost 776 [773..783] · grower watch×5 · growerMb 417 [398..459] · innocentBy {}×5 · top 792 [781..803] · room 232 [221..243] · lateMax 3.2 [1.3..3.5] · late99 1.2 [1.2..1.3] · tickMax 1.4 [1..2.2] · goneMost 37.7 [31.3..40.7]

**what=build limit=1024 grow=fast when=heavy builds=1 app=huge set=changed** (5) patience 25000 · heldBefore 8.2 [8..8.4] · ok 1 · buildEnded ok×5 · waitFirst 0.2 [0.2..48.6] · waitLast 0.2 [0.2..48.6] · took 3336 [3190..3576] · all 3338 [3192..3626] · buildMost 782 [772..785] · grower watch×5 · growerMb 440 [417..448] · innocentBy {}×5 · top 802 [793..810] · room 222 [214..231] · lateMax 1.8 [1.2..9.4] · late99 1.2 [1.2..2.3] · tickMax 1.5 [1..4.3] · goneMost 36.6 [27.6..51]

**what=build limit=1024 grow=slow when=start builds=1 app=huge set=changed** (5) patience 25000 · heldBefore 8.2 [8.1..8.5] · ok 1 [0..1] · buildEnded ok×4, check: watch×1 · waitFirst 0.2 [0.2..48.7] · waitLast 0.2 [0.2..48.7] · took 3328 [3226..3891] · all 3346 [3276..3892] · buildMost 782 [770..782] · grower last×5 · growerMb 366 [366..367] · innocentBy {}×5 · top 805 [790..815] · room 219 [209..234] · lateMax 1.3 [1.1..2.2] · late99 1.2 [0.6..1.7] · tickMax 1.2 [1.1..3.6] · goneMost 27.7 [22..35.8]

**what=build limit=1024 wa=1 grow=fast when=start builds=1 app=huge set=changed** (5) patience 25000 · running 1 · heldBefore 79.4 [79.2..80] · ok 1 · buildEnded ok×5 · waitFirst 8.4 [2.4..14.7] · waitLast 8.4 [2.4..14.7] · took 3281 [3212..3609] · all 3292 [3228..3613] · buildMost 783 [771..783] · grower watch×5 · growerMb 413 [392..462] · innocent 1 · innocentBy.last 1 · lost 1 [0..1] · lostServer 1 [0..1] · awayMost 260 [238..339] · before.calls 31 [30..31] · before.p50 46.1 [46..47] · before.p99 49.6 [48.7..58.7] · inBuild.calls 49 [48..54] · inBuild.lost 1 [0..1] · inBuild.p50 47.1 [47..47.2] · inBuild.p99 285 [261..339] · top 860 [851..863] · room 164 [161..173] · lateMax 7.9 [7.6..8.5] · late99 1.6 [0.4..2.7] · tickMax 1.1 [1..1.7] · goneMost 36.3 [30.7..38.3]

**what=build limit=1024 wa=1 grow=fast when=heavy builds=1 app=huge set=changed** (5) patience 25000 · running 1 · heldBefore 79.5 [79.2..81.1] · ok 1 · buildEnded ok×5 · waitFirst 7.8 [1.9..15.3] · waitLast 7.8 [1.9..15.3] · took 3409 [3229..3636] · all 3413 [3246..3644] · buildMost 781 [775..782] · grower watch×5 · growerMb 440 [420..458] · innocent 1 · innocentBy.last 1 · lost 1 [0..1] · lostServer 1 [0..1] · awayMost 251 [217..269] · before.calls 31 [30..31] · before.p50 46.4 [46.1..46.9] · before.p99 50.8 [49.4..52.1] · inLine.calls 0 [0..1] · inLine.p50 47.5 (none in 4) · inLine.p99 47.5 (none in 4) · inBuild.calls 51 [49..55] · inBuild.lost 1 [0..1] · inBuild.p50 47.2 [47..47.3] · inBuild.p99 264 [252..277] · top 865 [849..874] · room 159 [150..175] · lateMax 7.9 [7.6..8.3] · late99 2 [0.6..2.9] · tickMax 1.3 [1.2..4.2] · goneMost 34.9 [32.3..38.3]

**what=build limit=1024 wa=1 grow=slow when=start builds=1 app=huge set=changed** (5) patience 25000 · running 1 · heldBefore 79.6 [79.4..81.4] · buildEnded check: watch×5 · waitFirst 8 [6.1..48.9] · waitLast 8 [6.1..48.9] · took 3313 [3201..3330] · all 3323 [3211..3380] · buildMost 717 [710..727] · grower last×5 · growerMb 364 [350..366] · innocent 1 · innocentBy.last 1 · lost 1 [0..1] · lostServer 1 [0..1] · awayMost 300 [197..353] · before.calls 30 [30..31] · before.p50 46.5 [46.1..46.6] · before.p99 49.3 [48.9..62.8] · inLine.calls 1 [0..1] · inLine.p50 50 [47.1..54.6] (none in 2) · inLine.p99 50 [47.1..54.6] (none in 2) · inBuild.calls 48 [48..50] · inBuild.lost 1 [0..1] · inBuild.p50 47.3 [47..47.4] · inBuild.p99 302 [247..355] · startWaits 0 [0..1] · startWaitMost 100 [100..100] (none in 3) · top 803 [784..811] · room 221 [213..240] · lateMax 8 [7.9..8.8] · late99 0.5 [0.5..1.8] · tickMax 3.1 [1.7..4] · goneMost 30.9 [23.3..41.2]

**what=build limit=1024 wa=1 grow=slow when=heavy builds=1 app=huge set=changed** (5) patience 25000 · running 1 · heldBefore 79.4 [79.4..79.9] · ok 1 · buildEnded ok×5 · waitFirst 5.5 [3.6..10.2] · waitLast 5.5 [3.6..10.2] · took 3465 [3369..4080] · all 3470 [3375..4087] · buildMost 776 [773..785] · grower last×5 · growerMb 270 [269..286] · innocent 1 · innocentBy.last 1 · lost 1 [0..1] · lostServer 1 [0..1] · awayMost 261 [216..328] · before.calls 31 [30..31] · before.p50 46.3 [46.2..46.7] · before.p99 49.3 [48.9..49.5] · inLine.calls 0 [0..1] · inLine.p50 46.9 (none in 4) · inLine.p99 46.9 (none in 4) · inBuild.calls 52 [50..60] · inBuild.lost 1 [0..1] · inBuild.p50 47.3 [47.1..47.4] · inBuild.p99 277 [263..330] · top 851 [844..860] · room 173 [164..180] · lateMax 8.2 [7.8..8.4] · late99 1.1 [0.1..2.1] · tickMax 1.3 [1..2.8] · goneMost 21.5 [16.9..23.6]

**what=build limit=1024 wa=1 grow=fast when=heavy builds=1 app=huge set=changed lastfix=true** (5) patience 25000 · running 1 · heldBefore 79.5 [79.2..79.7] · ok 1 · buildEnded ok×5 · waitFirst 2.8 [0.9..46.2] · waitLast 2.8 [0.9..46.2] · took 3390 [3354..3644] · all 3404 [3359..3651] · buildMost 782 [778..783] · grower watch×5 · growerMb 409 [398..434] · innocent 0 [0..1] · innocentBy {}×4 in 4 · lost 0 [0..1] · lostServer 0 [0..1] · awayMost 299 (none in 4) · before.calls 30 · before.p50 46.9 [46.6..47.1] · before.p99 49.6 [48.9..49.8] · inLine.calls 0 [0..1] · inLine.p50 46.7 (none in 4) · inLine.p99 46.7 (none in 4) · inBuild.calls 54 [51..59] · inBuild.lost 0 [0..1] · inBuild.p50 47.4 [47.2..47.5] · inBuild.p99 57.4 [51.3..302] · top 874 [870..878] · room 150 [146..154] · lateMax 8.3 [8.1..9.1] · late99 2.1 [0.7..8.2] · tickMax 1.2 [1.2..1.3] · goneMost 35.5 [28.6..40.2] · innocentBy.last 1 in 1

**what=build limit=1024 wa=1 grow=slow when=start builds=1 app=huge set=changed lastfix=true** (5) patience 25000 · running 1 · heldBefore 79.6 [79.1..79.8] · buildEnded check: watch×5 · waitFirst 10 [6.7..45.3] · waitLast 10 [6.7..45.3] · took 3346 [3277..3882] · all 3354 [3288..3891] · buildMost 725 [708..729] · grower last×5 · growerMb 367 [361..367] · innocentBy {}×5 · before.calls 30 [30..31] · before.p50 46.4 [46.3..46.7] · before.p99 49.4 [49.1..51.1] · inLine.calls 1 [0..1] · inLine.p50 50 [48..51.4] (none in 2) · inLine.p99 50 [48..51.4] (none in 2) · inBuild.calls 53 [52..61] · inBuild.p50 47.1 [47..47.7] · inBuild.p99 54.9 [53.7..56.2] · top 805 [791..825] · room 219 [199..233] · lateMax 7.9 [7.8..8.6] · late99 1.9 [1.4..5.9] · tickMax 1.3 [1.2..2] · goneMost 28.1 [25.1..38]

**what=build limit=1024 wa=1 grow=slow when=heavy builds=1 app=huge set=changed lastfix=true** (5) patience 25000 · running 1 · heldBefore 79.4 [79.2..79.7] · ok 1 · buildEnded ok×5 · waitFirst 8.5 [4.1..48.2] · waitLast 8.5 [4.1..48.2] · took 3420 [3299..3495] · all 3426 [3309..3545] · buildMost 782 [775..783] · grower last×5 · growerMb 285 [270..286] · innocent 0 [0..1] · innocentBy {}×4 in 4 · awayMost 298 (none in 4) · before.calls 30 [30..31] · before.p50 46.5 [46.1..47.4] · before.p99 49.4 [48.9..50.6] · inLine.calls 1 [0..1] · inLine.p50 50 [47.8..53.7] (none in 2) · inLine.p99 50 [47.8..53.7] (none in 2) · inBuild.calls 55 [48..55] · inBuild.p50 47.1 [47..47.6] · inBuild.p99 56.1 [52.3..357] · startWaits 0 [0..1] · startWaitMost 100 (none in 4) · top 860 [856..875] · room 164 [149..168] · lateMax 8 [7.9..8.3] · late99 1.1 [0.7..5.5] · tickMax 1.4 [1..3.6] · goneMost 23.2 [21.6..25.1] · innocentBy.last 1 in 1

**what=build limit=1024 wa=1 grow=fast when=heavy builds=1 app=huge set=cap512** (5) patience 25000 · running 1 · heldBefore 79.5 [79.2..79.5] · ok 1 · buildEnded ok×5 · waitFirst 10.7 [6..48.1] · waitLast 10.7 [6..48.1] · took 3406 [3278..3467] · all 3442 [3289..3504] · buildMost 782 [775..785] · grower watch×5 · growerMb 566 [533..575] · innocent 2 · innocentBy.last 2 · lost 1 [1..2] · lostServer 1 [1..2] · awayMost 283 [239..307] · before.calls 30 [30..31] · before.p50 46.5 [46.1..47.3] · before.p99 49.7 [49.4..50.1] · inLine.calls 1 [0..1] · inLine.p50 47.9 [46.7..53.5] (none in 2) · inLine.p99 47.9 [46.7..53.5] (none in 2) · inBuild.calls 47 [45..49] · inBuild.lost 1 [1..2] · inBuild.p50 47.2 [47..47.7] · inBuild.p99 252 [228..303] · top 848 [837..878] · room 176 [146..187] · lateMax 8 [7.9..8.6] · late99 1.6 [1..3.1] · tickMax 1.2 [1.2..1.5] · goneMost 42.4 [41.2..47.4]

**what=build limit=1024 wa=1 grow=slow when=heavy builds=1 app=huge set=cap512** (5) patience 25000 · running 1 · heldBefore 79.4 [79.4..80] · ok 1 · buildEnded ok×5 · waitFirst 7.8 [1.3..41.1] · waitLast 7.8 [1.3..41.1] · took 3465 [3348..3995] · all 3474 [3390..4003] · buildMost 782 [775..783] · grower last×5 · growerMb 270 [269..270] · innocent 2 · innocentBy.last 2 · lost 2 [1..2] · lostServer 2 [1..2] · awayMost 287 [245..577] · before.calls 30 [30..31] · before.p50 46.4 [46.3..47.4] · before.p99 49.4 [48.9..50.1] · inLine.calls 0 [0..1] · inLine.p50 47.7 [46.1..47.7] (none in 3) · inLine.p99 47.7 [46.1..47.7] (none in 3) · inBuild.calls 49 [47..56] · inBuild.lost 2 [1..2] · inBuild.p50 47.2 [46.9..47.6] · inBuild.p99 249 [242..289] · top 844 [832..875] · room 181 [149..192] · lateMax 7.9 [7.7..9.4] · late99 1 [0.7..4] · tickMax 1.8 [1..3.3] · goneMost 18.9 [17.1..26.1]

**what=build limit=1024 wa=1 grow= when= builds=1 app=huge probe=true set=changed** (5) patience 25000 · running 7 · heldBefore 173 [173..174] · ok 1 · buildEnded ok×5 · waitFirst 86.3 [78.1..98] · waitLast 86.3 [78.1..98] · took 2645 [2571..2736] · all 2727 [2661..2823] · buildMost 783 [781..784] · innocent 1 [1..3] · innocentBy.last 1 [1..3] · lost 1 [0..1] · lostServer 1 [0..5] · awayMost 315 [264..319] · before.calls 30 · before.p50 48 [47.1..48] · before.p99 50.2 [49.8..50.7] · inLine.calls 1 [1..2] · inLine.p50 49.6 [46.8..56.1] · inLine.p99 49.6 [46.8..56.1] · inBuild.calls 38 [38..40] · inBuild.lost 1 [0..1] · inBuild.p50 47.9 [47.1..48.1] · inBuild.p99 323 [310..373] · sleepLine.calls 1 · sleepLine.p50 27.9 [27.2..28.9] · sleepLine.p99 27.9 [27.2..28.9] · sleepBuild.calls 29 [29..30] · sleepBuild.lost 0 [0..5] · sleepBuild.over1 4 [2..5] · sleepBuild.p50 91 [85.1..100] · sleepBuild.p99 2172 [2091..2466] · startWaits 3 [2..3] · startWaitMost 2087 [2074..2339] · top 886 [882..913] · room 138 [111..142] · stops 24 [22..25] · lateMax 10.5 [8.9..10.9] · late99 1.9 [1.7..3.7] · tickMax 1.3 [1.1..1.6] · goneMost 8.3 [6.2..18.8]

**what=build limit=1024 wa=1 grow= when= builds=1 app=huge probe=true set=changed lastfix=true** (5) patience 25000 · running 7 · heldBefore 173 [173..175] · ok 1 · buildEnded ok×5 · waitFirst 89.1 [85.7..99.8] · waitLast 89.1 [85.7..99.8] · took 2637 [2621..2860] · all 2727 [2712..2950] · buildMost 784 [781..786] · innocent 0 [0..1] · innocentBy.last 1 in 1 · awayMost 295 (none in 4) · before.calls 30 · before.p50 48 [47..48.1] · before.p99 50 [49.9..50.6] · inLine.calls 1 [1..2] · inLine.p50 48.9 [47.3..56.9] · inLine.p99 48.9 [47.3..56.9] · inBuild.calls 43 [38..46] · inBuild.p50 48 [47.2..48.2] · inBuild.p99 60.1 [53.1..335] · sleepLine.calls 1 · sleepLine.p50 28.4 [28.1..75.9] · sleepLine.p99 28.4 [28.1..75.9] · sleepBuild.calls 29 [29..31] · sleepBuild.over1 5 [5..6] · sleepBuild.p50 91.6 [90.5..116] · sleepBuild.p99 2517 [2432..2723] · startWaits 3 [2..3] · startWaitMost 2437 [2333..2642] · top 893 [890..899] · room 131 [125..134] · stops 23 [23..24] · lateMax 9.5 [8.7..10.7] · late99 2.8 [2.1..4.5] · tickMax 1.4 [1..2.5] · goneMost 7.9 [5.9..10.7] · innocentBy {}×4 in 4

**what=build limit=1024 wa=1 grow= when= builds=1 app=huge probe=true set=cap512** (5) patience 25000 · running 7 · heldBefore 173 [173..174] · ok 1 · buildEnded ok×5 · waitFirst 85.9 [82.1..91.4] · waitLast 85.9 [82.1..91.4] · took 2739 [2660..2758] · all 2826 [2745..2842] · buildMost 783 [780..784] · innocent 3 [1..4] · innocentBy.last 3 [1..4] · lost 1 [0..2] · lostServer 5 [0..6] · awayMost 305 [292..334] · before.calls 30 · before.p50 48 [47.2..48.1] · before.p99 50.3 [49.9..50.7] · inLine.calls 1 [1..2] · inLine.p50 47.5 [47.4..49.7] · inLine.p99 47.5 [47.4..49.7] · inBuild.calls 37 [35..40] · inBuild.lost 1 [0..2] · inBuild.p50 48.2 [47.2..48.3] · inBuild.p99 309 [272..345] · sleepLine.calls 1 · sleepLine.p50 28.4 [27.3..29.3] · sleepLine.p99 28.4 [27.3..29.3] · sleepBuild.calls 30 [29..30] · sleepBuild.lost 4 [0..5] · sleepBuild.over1 2 [2..4] · sleepBuild.p50 94.4 [94..107] · sleepBuild.p99 2098 [1873..2204] · startWaits 3 [2..4] · startWaitMost 1989 [1777..2087] · top 882 [843..896] · room 142 [128..181] · stops 24 [23..26] · lateMax 9.8 [9.4..18.1] · late99 4.4 [2..9] · tickMax 1.3 [1.1..4.1] · goneMost 12.1 [7.8..16.5]

**what=build limit=1024 wa=1 grow= when= builds=1 app=huge set=changed** (5) patience 25000 · running 1 · heldBefore 79.6 [79.4..81.5] · ok 1 · buildEnded ok×5 · waitFirst 39.5 [0.3..41.4] · waitLast 39.5 [0.3..41.4] · took 2510 [2421..2563] · all 2551 [2422..2606] · buildMost 782 [770..785] · innocent 1 · innocentBy.last 1 · lost 1 · lostServer 1 · awayMost 285 [259..328] · before.calls 30 · before.p50 48.2 [47.2..48.3] · before.p99 50.4 [49.9..50.7] · inBuild.calls 37 [36..37] · inBuild.lost 1 · inBuild.p50 48.1 [47.6..48.3] · inBuild.p99 289 [263..329] · top 839 [834..861] · room 185 [163..190] · lateMax 9.5 [8.6..10.6] · late99 3.3 [0.1..8.4] · tickMax 1 [0.8..2.5] · goneMost 5.2 [3.2..20.1]

**what=build limit=1024 busy=2 grow= when= builds=1 app=huge probe=true set=changed** (5) patience 25000 · running 8 · heldBefore 146 [145..146] · ok 1 · buildEnded ok×5 · waitFirst 87.9 [87.7..89.6] · waitLast 87.9 [87.7..89.6] · took 2807 [2677..2913] · all 2897 [2767..3004] · buildMost 782 [779..786] · innocentBy {}×5 · before.calls 58 · before.p50 47.8 [47.2..47.9] · before.p99 108 [105..109] · inLine.calls 4 [2..4] · inLine.p50 50.7 [47.3..51.9] · inLine.p99 52.1 [47.3..54.3] · inBuild.calls 86 [86..91] · inBuild.p50 47.9 [47.5..48.2] · inBuild.p99 114 [53.9..160] · sleepLine.calls 1 · sleepLine.p50 27.8 [27.4..28.3] · sleepLine.p99 27.8 [27.4..28.3] · sleepBuild.calls 31 [29..32] · sleepBuild.p50 82.5 [79.4..82.6] · sleepBuild.p99 149 [130..166] · top 892 [872..905] · room 132 [119..152] · stops 28 [25..29] · lateMax 9.9 [8..10.2] · late99 3 [1.8..3.6] · tickMax 1.3 [1.2..1.5] · goneMost 11.4 [8.9..18.5]

**what=build limit=1024 busy=2 grow= when= builds=1 app=huge probe=true set=changed lastfix=true** (5) patience 25000 · running 8 · heldBefore 146 [146..146] · ok 1 · buildEnded ok×5 · waitFirst 88.1 [87..89] · waitLast 88.1 [87..89] · took 2675 [2526..2715] · all 2765 [2616..2804] · buildMost 784 [781..784] · innocentBy {}×5 · before.calls 58 · before.p50 47.9 [47.3..48] · before.p99 118 [115..122] · inLine.calls 2 [2..4] · inLine.p50 49.9 [47.5..55] · inLine.p99 49.9 [47.5..55.1] · inBuild.calls 84 [82..86] · inBuild.p50 48.1 [47..48.2] · inBuild.p99 57.4 [55.5..172] · sleepLine.calls 1 · sleepLine.p50 27.8 [27.4..28.8] · sleepLine.p99 27.8 [27.4..28.8] · sleepBuild.calls 29 [28..30] · sleepBuild.p50 79.9 [78.1..84] · sleepBuild.p99 150 [107..167] · top 885 [883..903] · room 139 [121..141] · stops 24 [23..27] · lateMax 9.6 [9.4..11] · late99 2.3 [1.7..8.4] · tickMax 1.3 [1.1..4.4] · goneMost 10.4 [8.2..12.6]

**what=build limit=1024 idle=1 grow= when= builds=1 app=huge probe=true set=changed** (5) patience 25000 · running 34 · heldBefore 516 [516..517] · ok 1 · buildEnded ok×5 · waitFirst 68.7 [52.5..87.9] · waitLast 68.7 [52.5..87.9] · took 2574 [2484..2849] · all 2663 [2554..2905] · buildMost 782 [776..784] · innocentBy {}×5 · sleepLine.calls 1 · sleepLine.p50 31.6 [27.3..44.5] · sleepLine.p99 31.6 [27.3..44.5] · sleepBuild.calls 29 [28..31] · sleepBuild.p50 76.4 [30.6..78.7] · sleepBuild.p99 114 [102..133] · top 895 [868..904] · room 130 [120..156] · stops 50 [45..53] · lateMax 6.9 [1.9..7.3] · late99 1.3 [1.2..1.7] · tickMax 1.6 [1.3..1.8] · goneMost 16.9 [14.3..17.8]

**what=build limit=1024 idle=1 grow= when= builds=2 app=huge probe=true set=changed** (5) patience 25000 · running 34 · heldBefore 516 [516..517] · ok 2 · buildEnded ok + ok×5 · waitFirst 62.8 [54.5..93.5] · waitLast 2706 [2555..2794] · took 2619 [2560..2682] · all 5223 [5175..5429] · buildMost 783 [779..785] · innocentBy {}×5 · sleepLine.calls 1 [1..2] · sleepLine.p50 38.2 [28.1..40.5] · sleepLine.p99 38.2 [28.1..40.5] · sleepBuild.calls 54 [53..56] · sleepBuild.p50 78.1 [31.7..79.9] · sleepBuild.p99 163 [110..181] · top 892 [889..906] · room 132 [118..135] · stops 67 [56..71] · lateMax 3.4 [2..7.3] · late99 1.6 [1.2..3.3] · tickMax 2 [1.4..2.4] · goneMost 16.4 [14.6..17.9]

**what=build limit=1024 idle=1 grow= when= builds=2 app=huge probe=true set=cap512** (5) patience 25000 · running 27 · heldBefore 413 [413..414] · ok 2 · buildEnded ok + ok×5 · waitFirst 83.8 [56.1..94.5] · waitLast 2662 [2634..2705] · took 2620 [2534..2678] · all 5302 [5177..5339] · buildMost 782 [781..784] · innocentBy {}×5 · sleepLine.calls 1 [1..2] · sleepLine.p50 32.2 [28..111] · sleepLine.p99 32.2 [28..111] · sleepBuild.calls 55 [53..55] · sleepBuild.p50 74.7 [30.9..78.1] · sleepBuild.p99 138 [107..180] · top 893 [887..901] · room 131 [123..137] · stops 57 [51..57] · lateMax 3.8 [1.8..7.9] · late99 2.5 [1.2..6.9] · tickMax 1.4 [1.3..12.4] · goneMost 11.7 [11.2..14.2]

**what=build limit=1024 wa=2 grow= when= builds=1 app=huge set=changed** (5) patience 25000 · running 2 · heldBefore 149 [148..149] · gaveUp 1 · buildEnded gave up×5 · waitFirst 25000 [25000..25000] · waitLast 25000 [25000..25000] · all 25000 [25000..25001] · innocentBy {}×5 · before.calls 67 [67..68] · before.p50 47.8 [47..47.9] · before.p99 55.5 [54.3..55.9] · inLine.calls 746 [744..756] · inLine.p50 47.6 [46.8..47.8] · inLine.p99 48.4 [47.6..49] · top 165 [164..167] · room 859 [857..860] · lateMax 9.4 [9..10.3] · late99 0.1 [0.1..0.2] · tickMax 0.3 [0.3..0.5]

**what=build limit=1024 wa=2 grow= when= builds=1 app=small set=changed** (5) patience 25000 · running 2 · heldBefore 148 [148..149] · gaveUp 1 · buildEnded gave up×5 · waitFirst 25000 [25000..25000] · waitLast 25000 [25000..25000] · all 25000 [25000..25001] · innocentBy {}×5 · before.calls 67 [67..68] · before.p50 47.8 [46.9..47.9] · before.p99 54.5 [53.5..54.9] · inLine.calls 746 [746..755] · inLine.p50 47.7 [46.9..47.7] · inLine.p99 48.6 [47.6..48.6] · top 166 [164..167] · room 858 [857..860] · lateMax 9.6 [8.8..9.8] · late99 0.1 [0.1..0.2] · tickMax 0.3 [0.2..0.3]

**what=calls app=bare kind=rows77 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1099 [1096..1103] · most 1161 [1157..1164] · mostMb 7.6 · mostCalls 100 · mostLine 95 [81..95] · peak 111 [110..114]

**what=calls app=bare kind=rows77 callers=100 secs=10** (5) set changed×5 · answered 1000 · said {}×5 · p50 1010 [1010..1011] · most 1163 [1158..1167] · mostMb 7.6 · mostCalls 100 · mostLine 95 [84..96] · peak 190 [187..194]

**what=calls app=bare kind=rows200 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1103 [1098..1123] · most 1164 [1158..1184] · mostMb 19.6 · mostCalls 100 · mostLine 96 [95..96] · peak 135 [130..138]

**what=calls app=bare kind=rows200 callers=100 secs=10** (5) set changed×5 · answered 1000 · said {}×5 · p50 1011 [1011..1012] · most 1166 [1158..1181] · mostMb 19.6 · mostCalls 100 · mostLine 96 [95..96] · peak 277 [270..288]

**what=calls app=bare kind=rows256 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1102 [1097..1114] · most 1165 [1159..1176] · mostMb 25 · mostCalls 100 · mostLine 95 [95..96] · peak 156 [155..157]

**what=calls app=bare kind=rows256 callers=100 secs=10** (5) set changed×5 · answered 1000 · said {}×5 · p50 1012 [1012..1014] · most 1173 [1162..1184] · mostMb 25 · mostCalls 100 · mostLine 95 [95..96] · peak 265 [75.5..280] · swaps 0 [0..1]

**what=calls app=bare kind=in256 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 395 [373..417] · most 404 [394..424] · mostMb 25 · mostCalls 100 · peak 154 [133..161]

**what=calls app=bare kind=in256 callers=100 secs=10** (5) set changed×5 · answered 3293 [3272..3300] · said {}×5 · p50 302 [302..303] · most 420 [412..444] · mostMb 25 · mostCalls 100 · peak 294 [286..295]

**what=calls app=bare kind=three77 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1353 [1351..1372] · most 1413 [1412..1434] · mostMb 7.6 · mostCalls 100 · mostLine 96 · peak 139 [133..140]

**what=calls app=bare kind=three77 callers=100 secs=10** (5) set changed×5 · answered 976 [974..977] · said {}×5 · p50 1020 [1020..1021] · most 1416 [1411..1432] · mostMb 7.6 · mostCalls 100 · mostLine 96 · peak 261 [246..270]

**what=calls app=bare kind=three256 callers=100** (5) set changed×5 · answered 6 [5..6] · limited 94 [94..95] · said.429 limit_reached at a statement 94 [94..95] · p50 1188 [1184..1200] · most 1193 [1190..1205] · mostMb 25 · mostCalls 100 · mostLine 96 · refusedBy.statements 94 [94..95] · peak 157 [150..157]

**what=calls app=bare kind=three256 callers=100 secs=10** (5) set changed×5 · answered 585 [414..682] · limited 1860 [1378..2598] · said.429 limit_reached at a statement 1860 [1378..2598] · p50 1071 [1041..1115] · most 1264 [1218..1299] · mostMb 25 · mostCalls 100 · mostLine 96 · refusedBy.statements 1860 [1378..2598] · peak 318 [314..337] · swaps 1

**what=calls app=wa kind=rows77 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1100 [1096..1104] · most 1162 [1158..1164] · mostMb 7.6 · mostCalls 100 · mostLine 96 · peak 149 [148..149]

**what=calls app=wa kind=rows77 callers=100 secs=10** (5) set changed×5 · answered 1000 · said {}×5 · p50 1009 [1009..1010] · most 1163 [1158..1164] · mostMb 7.6 · mostCalls 100 · mostLine 96 · peak 235 [226..236]

**what=calls app=wa kind=rows200 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1097 [1096..1102] · most 1158 [1157..1164] · mostMb 19.6 · mostCalls 100 · mostLine 96 · peak 168 [168..168]

**what=calls app=wa kind=rows200 callers=100 secs=10** (5) set changed×5 · answered 1000 · said {}×5 · p50 1011 [1010..1012] · most 1164 [1158..1167] · mostMb 19.6 · mostCalls 100 · mostLine 96 · peak 288 [274..294]

**what=calls app=wa kind=rows256 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1100 [1096..1106] · most 1160 [1159..1166] · mostMb 25 · mostCalls 100 · mostLine 96 · peak 186 [181..187]

**what=calls app=wa kind=rows256 callers=100 secs=10** (5) set changed×5 · answered 1000 · said {}×5 · p50 1012 [1010..1013] · most 1169 [1165..1175] · mostMb 25 · mostCalls 100 · mostLine 96 · peak 279 [134..296] · swaps 0 [0..1]

**what=calls app=wa kind=in256 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 401 [385..402] · most 406 [395..420] · mostMb 25 · mostCalls 100 · peak 175 [171..204]

**what=calls app=wa kind=in256 callers=100 secs=10** (5) set changed×5 · answered 2937 [2755..3200] · failed 100 [0..200] · said.FAILED ECONNRESET ECONNRESET: The socket con 199 [100..200] in 4 · p50 304 [303..306] · most 702 [416..718] · mostMb 25 · mostCalls 100 · peak 382 [285..383] · ended watch at 380,watch at 380×1, ×1, watch at 380×1, watch at 380,watch at 390×1, watch at 390×1 · swaps 1 · said {}×1 in 1

**what=calls app=wa kind=three77 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1352 [1350..1362] · most 1413 [1412..1424] · mostMb 7.6 · mostCalls 100 · mostLine 96 · peak 171 [170..171]

**what=calls app=wa kind=three77 callers=100 secs=10** (5) set changed×5 · answered 936 · said {}×5 · p50 1021 [1020..1021] · most 1416 [1412..1418] · mostMb 7.6 · mostCalls 100 · mostLine 96 · peak 271 [271..283]

**what=calls app=wa kind=three256 callers=100** (5) set changed×5 · answered 6 [5..6] · limited 94 [94..95] · said.429 limit_reached at a statement 94 [94..95] · p50 1194 [1189..1207] · most 1197 [1196..1213] · mostMb 25 · mostCalls 100 · mostLine 96 · refusedBy.statements 94 [94..95] · peak 192 [190..192]

**what=calls app=wa kind=three256 callers=100 secs=10** (5) set changed×5 · answered 520 [324..743] · limited 1977 [1137..2863] · said.429 limit_reached at a statement 1977 [1137..2863] · p50 1072 [1030..1141] · most 1254 [1207..1295] · mostMb 25 · mostCalls 100 · mostLine 96 · refusedBy.statements 1977 [1137..2863] · peak 356 [345..367] · swaps 1

**what=calls app=g12-ascii kind=rows77 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1095 [1093..1099] · most 1156 [1155..1161] · mostMb 7.6 · mostCalls 100 · mostLine 96 · peak 172 [171..173]

**what=calls app=g12-ascii kind=rows77 callers=100 secs=10** (5) set changed×5 · answered 1000 · said {}×5 · p50 1009 [1009..1009] · most 1156 [1154..1160] · mostMb 7.6 · mostCalls 100 · mostLine 96 · peak 238 [234..245]

**what=calls app=g12-ascii kind=rows200 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1095 [1092..1098] · most 1156 [1153..1159] · mostMb 19.6 · mostCalls 100 · mostLine 96 · peak 190 [190..191]

**what=calls app=g12-ascii kind=rows200 callers=100 secs=10** (5) set changed×5 · answered 1000 · said {}×5 · p50 1011 [1010..1012] · most 1157 [1154..1165] · mostMb 19.6 · mostCalls 100 · mostLine 96 · peak 297 [161..299] · swaps 0 [0..1]

**what=calls app=g12-ascii kind=rows256 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1098 [1094..1099] · most 1161 [1155..1161] · mostMb 25 · mostCalls 100 · mostLine 96 · peak 198 [198..199]

**what=calls app=g12-ascii kind=rows256 callers=100 secs=10** (5) set changed×5 · answered 1000 · said {}×5 · p50 1013 [1012..1015] · most 1160 [1157..1166] · mostMb 25 · mostCalls 100 · mostLine 96 · peak 227 [225..249] · swaps 1

**what=calls app=g12-ascii kind=in256 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 359 [351..404] · most 373 [371..409] · mostMb 25 · mostCalls 100 · peak 189 [185..215]

**what=calls app=g12-ascii kind=in256 callers=100 secs=10** (5) set changed×5 · answered 2758 [2736..2835] · failed 199 [199..200] · said.FAILED ECONNRESET ECONNRESET: The socket con 199 [199..200] · p50 305 [303..307] · most 716 [697..734] · mostMb 25 · mostCalls 100 · peak 334 [246..358] · ended watch at 380,watch at 380×2, watch at 390,watch at 390×2, watch at 380,watch at 390×1 · swaps 1

**what=calls app=g12-ascii kind=three77 callers=100** (5) set changed×5 · answered 100 · said {}×5 · p50 1349 [1347..1357] · most 1410 [1409..1419] · mostMb 7.6 · mostCalls 100 · mostLine 96 · peak 193 [193..194]

**what=calls app=g12-ascii kind=three77 callers=100 secs=10** (5) set changed×5 · answered 934 [931..936] · said {}×5 · p50 1021 [1020..1023] · most 1410 [1409..1421] · mostMb 7.6 · mostCalls 100 · mostLine 96 · peak 280 [274..280]

**what=calls app=g12-ascii kind=three256 callers=100** (5) set changed×5 · answered 5 [5..6] · limited 95 [94..95] · said.429 limit_reached at a statement 95 [94..95] · p50 1186 [1184..1198] · most 1194 [1192..1199] · mostMb 25 · mostCalls 100 · mostLine 96 · refusedBy.statements 95 [94..95] · peak 201 [201..202]

**what=calls app=g12-ascii kind=three256 callers=100 secs=10** (5) set changed×5 · answered 543 [453..679] · limited 1982 [1338..2261] · said.429 limit_reached at a statement 1982 [1338..2261] · p50 1063 [1030..1130] · most 1259 [1219..1334] · mostMb 25 · mostCalls 100 · mostLine 96 · refusedBy.statements 1982 [1338..2261] · peak 366 [354..372] · swaps 1

**what=replace app=bare work=churn set=changed at=300 secs=120 limit=6000** (5) rss50 292 [286..295] · rssMost 330 [321..335] · heldMost 292 [287..297] · calls 33060 [32551..33288] · lostTo {}×5 · p50 28.9 [28.7..29.2] · p99 44.5 [44.2..45.6] · most 66.5 [66.1..68.4] · swapCalls 87 [82..90] · swapP99 50.7 [48.1..67.2] · swapMost 50.7 [48.1..67.2] · by.replaced 2 · swaps 2 · swapEnds.replaced 2 · ready 74.5 [71..90.6] · drained 102 [101..113] · both 376 [356..394] · starts 1 · top 292 [287..297] · room 5708 [5703..5713] · lateMax 9.5 [9.4..11.3] · late99 0.8 [0.8..0.8] · tickMax 3.2 [2.6..4.6] · goneMost 20 [14.8..20.3]

**what=replace app=bare work=churn set=cap512 at=400 secs=120 limit=6000** (5) rss50 300 [286..301] · rssMost 334 [312..337] · heldMost 295 [281..295] · calls 33101 [32719..33493] · lostTo {}×5 · p50 28.8 [28.4..29.1] · p99 44.7 [44..45] · most 67.4 [66.6..74.7] · by {}×5 · swapEnds {}×5 · starts 1 · top 295 [281..295] · room 5705 [5705..5719] · lateMax 9.4 [8.9..9.9] · late99 0.8 [0.6..0.9] · tickMax 2.1 [1.4..2.6]

**what=replace app=g12-ascii work=churn set=changed at=300 secs=120 limit=6000** (5) rss50 316 [313..319] · rssMost 346 [344..350] · heldMost 390 [381..396] · calls 34109 [33233..34259] · lostTo {}×5 · p50 27.3 [27.2..28.1] · p99 47.6 [46.8..49.5] · most 68.9 [63.3..78.2] · swapCalls 248 [231..252] · swapP99 53.2 [52.3..62.4] · swapMost 65.5 [53.7..75.1] · by.replaced 2 · swaps 2 · swapEnds.replaced 2 · ready 369 [357..457] · drained 401 [394..483] · both 486 [463..507] · starts 1 · top 390 [381..396] · room 5610 [5604..5619] · lateMax 16 [14.7..20.2] · late99 1 [0.8..1] · tickMax 10.1 [9.3..10.7] · goneMost 29.6 [25.3..31.1]

**what=replace app=g12-ascii work=churn set=cap512 at=400 secs=120 limit=6000** (5) rss50 324 [320..325] · rssMost 350 [346..353] · heldMost 310 [307..314] · calls 34110 [33401..34483] · lostTo {}×5 · p50 27.4 [27.1..28] · p99 47.4 [46.5..48.7] · most 71.8 [67.4..85.6] · by {}×5 · swapEnds {}×5 · starts 1 · top 310 [307..314] · room 5690 [5686..5693] · lateMax 15.8 [15.2..16.8] · late99 0.8 [0.5..0.9] · tickMax 2.1 [1.4..2.9]

**what=replace app=wa work=churn listener=true set=changed at=300 secs=120 limit=6000** (5) rss50 312 [311..319] · rssMost 344 [340..347] · heldMost 353 [336..359] · calls 31468 [29707..31875] · lostTo {}×5 · p50 29.9 [29.4..31.7] · p99 50.1 [49.3..52.8] · most 77.3 [70.7..111] · swapCalls 207 [204..216] · swapP99 66.1 [62.5..76.9] · swapMost 71 [67.1..86.5] · by.replaced 2 · swaps 2 · swapEnds.replaced 2 · ready 347 [325..441] · drained 393 [376..494] · both 466 [431..475] · starts 1 · awayTimes 2 · awayMost 4.8 [1.3..13.3] · awaySum 6.5 [2.5..14.9] · copies 1 · top 353 [336..359] · room 5647 [5641..5664] · lateMax 12.8 [11.6..16.3] · late99 1 [0.6..1.1] · tickMax 5.5 [4.8..6.4] · goneMost 19.5 [15.7..26.5]

**what=replace app=wa work=churn listener=true set=cap512 at=400 secs=120 limit=6000** (5) rss50 316 [311..324] · rssMost 345 [343..351] · heldMost 301 [294..303] · calls 31121 [29836..32243] · lostTo {}×5 · p50 30.2 [29..31.6] · p99 50.4 [49.1..52.2] · most 79.2 [72.4..87.2] · by {}×5 · swapEnds {}×5 · starts 1 · copies 1 · top 301 [294..303] · room 5699 [5697..5706] · lateMax 13.2 [11.8..14.6] · late99 1.1 [0.9..1.1] · tickMax 2.1 [1.6..3.6]

**what=all-app limit=2048 day=true app=wa-calm set=cap512 at=400 minutes=25** (5) calls 1461 [1459..1461] · lostTo {}×5 · p50 26.9 [26.5..27.6] · p99 28.3 [28.1..29] · most 400 [327..509] · by {}×5 · swapEnds {}×5 · starts 1 · copies 1

**what=all-app limit=2048 day=true app=inbox set=cap512 at=400 minutes=25** (5) calls 4794 [4762..4835] · lostTo {}×5 · limited 1 [1..3] · p50 26 [21.9..27.1] · p99 41.7 [39.9..43.9] · most 382 [314..530] · by {}×5 · swapEnds {}×5 · starts 1 · copies 1

**what=all-app limit=2048 day=true app=page set=cap512 at=400 minutes=25** (5) calls 4775 [4758..4818] · lostTo {}×5 · p50 26.8 [26.2..27.5] · p99 43.1 [42.2..47.1] · most 372 [306..522] · by.stopped 1 [1..3] · swapEnds {}×5 · starts 2 [2..4]

**what=all-app limit=2048 day=true app=steps set=cap512 at=400 minutes=25** (5) calls 740 · lostTo {}×5 · p50 26.9 [26.5..27.6] · p99 28.9 [28.3..29.8] · most 186 [139..302] · by {}×2 in 2 · swapEnds {}×5 · starts 2 [1..2] · by.stopped 1 in 3

**what=all-app limit=2048 day=true app=sleeper set=cap512 at=400 minutes=25** (5) calls 750 · lostTo {}×5 · p50 27 [26.7..27.9] · p99 81.8 [75.4..97.6] · most 122 [122..188] · by.stopped 17 [12..25] · swapEnds {}×5 · starts 33 [28..41]

**what=all-app limit=2048 day=true app=pictures fetched set=cap512 at=400 minutes=25** (5) calls 26 [26..28] · lostTo {}×5 · p50 259 [244..261] · p99 460 [367..481] · most 460 [367..481]

**what=all-app limit=2048 day=true app=pictures sent in set=cap512 at=400 minutes=25** (5) calls 24 [24..28] · lostTo {}×5 · p50 249 [236..268] · p99 304 [274..333] · most 304 [274..333]

**what=all-app limit=2048 day=true app=a Step of 50 pages set=cap512 at=400 minutes=25** (5) calls 16 · lostTo {}×5 · p50 393 [348..454] · p99 404 [376..470] · most 404 [376..470]

**what=all-app limit=2048 day=true app=ten Steps at once set=cap512 at=400 minutes=25** (5) calls 20 · lostTo {}×5 · over1 10 [10..20] · p50 1199 [1003..1515] · p99 1246 [1053..1524] · most 1246 [1053..1524]

**what=all limit=2048 day=true set=cap512 at=400 minutes=25** (5) held50 686 [674..698] · held99 817 [804..824] · endedBy {}×5 · lastTook {}×5 · large.asked 2 · large.ok 2 · large.waitP50 10.2 [1.5..30.1] · large.waitMost 10.2 [1.5..30.1] · large.took 3870 [3269..4307] · small.asked 1 · small.ok 1 · small.waitP50 10.8 [1.7..30.6] · small.waitMost 10.8 [1.7..30.6] · small.took 297 [257..393] · two.asked 2 · two.ok 2 · two.waitP50 3560 [2855..4229] · two.waitMost 3560 [2855..4229] · two.took 3708 [2852..4227] · top 1540 [1524..1576] · room 508 [472..524] · stops 20 [14..29] · lateMax 169 [86.4..225] · late99 0.2 [0.1..0.3] · tickMax 4.6 [3.3..5.5] · goneMost 19.6 [16.2..24.8]

**what=all-app limit=2048 day=true app=wa-calm set=changed at=300 minutes=25** (5) calls 1460 [1459..1460] · lostTo {}×5 · p50 27.5 [27.5..27.8] · p99 28.7 [28.6..29] · most 342 [335..358] · by {}×5 · swapEnds {}×5 · starts 1 · copies 1

**what=all-app limit=2048 day=true app=inbox set=changed at=300 minutes=25** (5) calls 4791 [4739..4818] · lostTo {}×5 · limited 1 [1..2] · p50 26.8 [23.9..26.9] · p99 42.3 [40.8..42.7] · most 309 [274..339] · swapCalls 0 [0..2] · swapP99 60.7 [28.2..60.7] (none in 3) · swapMost 60.7 [28.2..60.7] (none in 3) · by.replaced 2 [1..2] in 2 · swaps 0 [0..2] · swapEnds.replaced 2 [1..2] in 2 · ready 207 [203..207] (none in 3) · drained 228 [212..228] (none in 3) · both 479 [477..479] (none in 3) · starts 1 · awayTimes 0 [0..2] · awayMost 3.6 [3.3..3.6] (none in 3) · awaySum 0 [0..4.9] · copies 1 · by {}×3 in 3 · swapEnds {}×3 in 3

**what=all-app limit=2048 day=true app=page set=changed at=300 minutes=25** (5) calls 4773 [4772..4880] · lostTo {}×5 · over1 0 [0..4] · p50 27.3 [27.3..27.6] · p99 43 [42.5..46] · most 332 [295..2337] · by.stopped 1 [1..2] in 4 · swapEnds {}×5 · starts 2 [1..3] · waited 0 [0..1] · waitedMost 2069 (none in 4) · by {}×1 in 1

**what=all-app limit=2048 day=true app=steps set=changed at=300 minutes=25** (5) calls 740 [739..740] · lostTo {}×5 · over1 0 [0..1] · p50 27.5 [27.5..27.8] · p99 28.8 [28.7..30.2] · most 219 [130..1545] · by {}×2 in 2 · swapEnds {}×5 · starts 2 [1..2] · waited 0 [0..1] · waitedMost 1458 (none in 4) · by.stopped 1 in 3

**what=all-app limit=2048 day=true app=sleeper set=changed at=300 minutes=25** (5) calls 750 · lostTo {}×5 · over1 0 [0..1] · p50 27.5 [27.4..27.7] · p99 76.8 [76..78.6] · most 133 [108..1100] · by.stopped 12 [3..16] · swapEnds {}×5 · starts 28 [19..32] · waited 0 [0..1] · waitedMost 1007 (none in 4)

**what=all-app limit=2048 day=true app=pictures fetched set=changed at=300 minutes=25** (5) calls 27 [26..28] · lostTo {}×5 · p50 259 [257..260] · p99 386 [385..402] · most 386 [385..402] · swapCalls 0 [0..3] · swapP99 311 (none in 4) · swapMost 311 (none in 4)

**what=all-app limit=2048 day=true app=pictures sent in set=changed at=300 minutes=25** (5) calls 24 [24..28] · lostTo {}×5 · limited 0 [0..2] · p50 256 [250..261] · p99 323 [309..333] · most 323 [309..333] · swapCalls 0 [0..3] · swapP99 305 (none in 4) · swapMost 305 (none in 4)

**what=all-app limit=2048 day=true app=a Step of 50 pages set=changed at=300 minutes=25** (5) calls 16 · lostTo {}×5 · p50 392 [388..394] · p99 401 [393..405] · most 401 [393..405]

**what=all-app limit=2048 day=true app=ten Steps at once set=changed at=300 minutes=25** (5) calls 20 · lostTo {}×5 · over1 20 [10..20] · p50 1210 [1165..1231] · p99 1238 [1227..1258] · most 1238 [1227..1258]

**what=all limit=2048 day=true set=changed at=300 minutes=25** (5) held50 686 [668..696] · held99 806 [783..833] · endedBy {}×5 · lastTook {}×5 · large.asked 2 · large.ok 2 · large.waitP50 12.9 [2.8..31.2] · large.waitMost 12.9 [2.8..31.2] · large.took 2565 [2324..2758] · small.asked 1 · small.ok 1 · small.waitP50 12.8 [1.5..31.2] · small.waitMost 12.8 [1.5..31.2] · small.took 223 [219..234] · two.asked 2 · two.ok 2 · two.waitP50 2604 [131..2652] · two.waitMost 2604 [131..2652] · two.took 2612 [2343..3041] · top 1508 [1499..1741] · room 540 [307..549] · stops 14 [3..19] · lateMax 114 [95.1..137] · late99 0.2 [0.2..0.2] · tickMax 3.7 [1.4..4.7] · goneMost 16.4 [3.8..35.3]

**what=replace app=wa work=churn listener=true deaf=true set=changed at=300 secs=120 limit=6000** (5) rss50 318 [315..321] · rssMost 350 [349..352] · heldMost 538 [505..557] · calls 33931 [33862..34100] · lostTo {}×5 · p50 27.5 [27.4..27.6] · p99 46 [45.2..46.1] · most 76.3 [69..82.6] · swapCalls 5866 [5760..5893] · swapP99 47.9 [47.4..52.4] · swapMost 68.6 [63.3..76.2] · by.replaced 2 · swaps 2 · swapEnds.replaced 2 · ready 310 [303..334] · drained 10315 [10310..10345] · both 660 [621..676] · starts 1 · awayTimes 2 · awayMost 39.8 [33.1..52.1] · awaySum 73.8 [64.7..89] · copies 1 · cuts 2 · top 538 [505..557] · room 5462 [5443..5495] · lateMax 12.9 [12.4..14.3] · late99 0.9 [0.9..1.1] · tickMax 5.4 [4.6..6.8] · goneMost 20.1 [17.1..23.8]

**what=fit limit=1024 mix=bare set=changed** (5) before 6.8 [6.3..7.6] · ceiling 524 · bare 35 · held 522 [522..523] · heldLater 509 [509..510] · top 524 [524..524] · room 500 [500..500] · stops 2 · lateMax 7.6 [7.3..9.9] · late99 1.4 [0.4..1.8] · tickMax 1.8 [1.1..2.1] · goneMost 2.9 [2.5..3.2]

**what=fit limit=1024 mix=wa set=changed** (5) before 6.4 [6.1..7.4] · ceiling 524 · wa 8 · held 557 [556..558] · heldLater 559 [558..559] · top 563 [560..563] · room 461 [461..464] · lateMax 10.1 [9.1..14.3] · late99 1 [0.6..3.7] · tickMax 1 [0.7..1.4]

**what=fit limit=1024 mix=mixed set=changed** (5) before 6.7 [5.9..7.2] · ceiling 524 · wa 5 · bare 11 · held 514 [513..514] · heldLater 515 [514..515] · top 515 [515..516] · room 509 [508..509] · stops 1 · lateMax 11.3 [9.4..12.9] · late99 1.9 [1..3.6] · tickMax 1 [0.6..1.1] · goneMost 2.8 [2.7..3.1]

**what=fit limit=1024 mix=bare set=cap512** (5) before 6.2 [6..7.4] · ceiling 424 · bare 28 · held 419 [419..421] · heldLater 420 [406..420] · top 422 [421..425] · room 602 [599..603] · stops 1 [1..2] · lateMax 8.4 [6.6..9] · late99 1.2 [0.4..2.1] · tickMax 1 [1..2.2] · goneMost 2.9 [2.4..3.2]

**what=fit limit=1024 mix=wa set=cap512** (5) before 6.3 [5.9..7.4] · ceiling 424 · wa 6 · held 419 [419..422] · heldLater 421 [421..424] · top 422 [421..425] · room 602 [599..603] · lateMax 10.3 [8.9..10.9] · late99 0.8 [0.6..2.7] · tickMax 0.5 [0.4..1]

**what=fit limit=1024 mix=mixed set=cap512** (5) before 6.3 [5.9..7.3] · ceiling 424 · wa 4 · bare 9 · held 417 [415..417] · heldLater 416 [415..418] · top 418 [417..419] · room 606 [605..607] · stops 1 · lateMax 10.5 [10.3..10.9] · late99 0.8 [0.4..2.9] · tickMax 0.6 [0.5..1] · goneMost 2.7 [2.6..3.2]

**what=fit limit=2048 mix=bare set=changed** (5) before 7 [6.4..7.7] · ceiling 1536 · bare 104 · held 1533 [1533..1534] · heldLater 1521 [1520..1522] · top 1536 [1536..1537] · room 512 [511..512] · stops 2 · lateMax 9.9 [8.9..11.9] · late99 1 [0.6..1.3] · tickMax 3.7 [3.2..4.2] · goneMost 3.2 [3.1..5.6]

**what=fit limit=2048 mix=wa set=changed** (5) before 6.8 [5.8..7] · ceiling 1536 · wa 23 · held 1573 [1572..1577] · heldLater 1571 [1570..1572] · top 1578 [1575..1580] · room 471 [468..473] · lateMax 12.8 [12.4..13.6] · late99 0.8 [0.6..1.1] · tickMax 1.5 [1.4..1.6]

**what=fit limit=2048 mix=mixed set=changed** (5) before 7.2 [6.2..7.6] · ceiling 1536 · wa 14 · bare 39 · held 1533 [1531..1534] · heldLater 1517 [1516..1528] · top 1537 [1534..1537] · room 511 [511..514] · stops 2 [1..2] · lateMax 12.7 [12.1..14.2] · late99 0.7 [0.4..1.1] · tickMax 2.3 [1.9..2.8] · goneMost 3 [3..5.3]

**what=fit limit=2048 mix=bare set=cap512** (5) before 6.7 [6.2..7] · ceiling 1448 · bare 98 · held 1445 [1444..1446] · heldLater 1433 [1431..1434] · top 1448 [1448..1451] · room 600 [597..600] · stops 2 · lateMax 10 [8.6..10.6] · late99 0.8 [0.6..1] · tickMax 3.3 [3.1..3.8] · goneMost 3.4 [3..4.5]

**what=fit limit=2048 mix=wa set=cap512** (5) before 7 [6.8..7.5] · ceiling 1448 · wa 21 · held 1438 [1437..1440] · heldLater 1436 [1434..1442] · top 1442 [1441..1444] · room 606 [604..607] · lateMax 13.2 [12.2..15] · late99 0.8 [0.4..1.1] · tickMax 1.4 [1.3..2]

**what=fit limit=2048 mix=mixed set=cap512** (5) before 6.5 [6.2..7.1] · ceiling 1448 · wa 13 · bare 37 · held 1438 [1437..1443] · heldLater 1435 [1434..1443] · top 1442 [1441..1445] · room 606 [603..607] · stops 1 · lateMax 13.1 [12.9..13.8] · late99 0.7 [0.6..0.9] · tickMax 2 [1.7..2.5] · goneMost 3.6 [3.2..3.8]

**what=full limit=1024 mix=wafull grow=typed set=changed** (5) before 7.5 [6.6..7.7] · ceiling 524 · apps 8 · waApps 8 · heldBefore 566 [566..568] · refusedAt 7 · growersEnded ["last"]×4, ["watch"]×1 · growerMb 359 [358..406] · innocentBy {}×5 · byLast 1 [0..1] · lostTo {}×5 · calls 649 [644..657] · p99 48.3 [48.1..50] · growP99 49.5 [48.3..50.3] · ms 198 [184..271] · top 781 [778..828] · room 243 [196..246] · lateMax 9.6 [8.2..10.4] · late99 0.3 [0.2..0.5] · tickMax 1.3 [1.2..1.4] · goneMost 23.1 [20.3..23.4]

**what=full limit=1024 mix=wafull grow=objects set=changed** (5) before 6.2 [5.7..7.4] · ceiling 524 · apps 8 · waApps 8 · heldBefore 566 [565..570] · refusedAt 7 · growersEnded ["V8"]×5 · growerMb 293 [0..299] · innocentBy {}×5 · lostTo {}×5 · calls 781 [733..790] · p99 48.6 [48.2..49.1] · growP99 52.8 [51.7..53.1] · ms 1460 [1059..1571] · top 720 [718..729] · room 304 [295..306] · lateMax 8.3 [8.1..8.8] · late99 0.4 [0.2..1.1] · tickMax 0.7 [0.7..1.1] · goneMost 0.2 [0.2..0.2]

**what=full limit=1024 mix=wafull grow=two set=changed** (5) before 6.4 [5.8..7] · ceiling 524 · apps 8 · waApps 8 · heldBefore 565 [564..569] · refusedAt 6 · growersEnded ["watch","last"]×4, ["last","watch"]×1 · growerMb 424 [411..452] · innocentBy {}×5 · byLast 1 · lostTo {}×5 · calls 565 [555..569] · p99 49 [48.1..49.3] · growP99 49.7 [49.3..50.6] · ms 268 [241..299] · top 842 [820..890] · room 182 [134..204] · lateMax 9.7 [8..13] · late99 0.4 [0.2..1.4] · tickMax 1.5 [1.4..1.6] · goneMost 29.6 [26.1..56.9]

**what=full limit=1024 mix=wa grow=typed set=changed** (5) before 6.5 [6.2..6.8] · ceiling 524 · apps 16 · waApps 5 · idle 11 · heldBefore 517 [517..518] · growersEnded ["watch"]×5 · growerMb 419 [404..422] · innocentBy {}×5 · lostTo {}×5 · calls 373 [372..376] · p99 48.6 [47.9..49.8] · growP99 49.1 [47.8..49.6] · ms 235 [219..239] · top 631 [616..635] · room 393 [390..408] · stops 11 · lateMax 9.2 [8.6..10.3] · late99 0.3 [0.1..0.5] · tickMax 1.7 [1.5..2.1] · goneMost 27.7 [24.9..28.3]

**what=full limit=1024 mix=wa grow=two set=changed** (5) before 6.7 [6.1..7.9] · ceiling 524 · apps 16 · waApps 5 · idle 11 · heldBefore 517 [517..519] · growersEnded ["watch","watch"]×3, ["last","watch"]×2 · growerMb 414 [410..438] · innocentBy {}×5 · byLast 0 [0..1] · lostTo {}×5 · calls 282 [279..283] · p99 48.3 [47.7..48.9] · growP99 51 [50.3..53.2] · ms 261 [244..276] · top 862 [782..889] · room 162 [135..242] · stops 11 · lateMax 9.3 [8.4..10.6] · late99 0.6 [0.1..1.4] · tickMax 2 [1.5..2.7] · goneMost 26 [24.6..30.7]

**what=full limit=1024 mix=wafull grow=typed set=cap512** (5) before 7 [6.9..7.5] · ceiling 424 · apps 6 · waApps 6 · heldBefore 425 [425..426] · refusedAt 5 · growersEnded ["last"]×5 · growerMb 470 [419..486] · innocentBy {}×5 · byLast 1 · lostTo {}×5 · calls 470 [468..475] · p99 48.3 [47.7..49.9] · growP99 48 [47.6..49.3] · ms 272 [224..287] · top 752 [701..767] · room 272 [257..323] · lateMax 8.7 [7.6..10.9] · late99 0.4 [0.1..0.5] · tickMax 1.2 [1.1..1.4] · goneMost 33.1 [25..40.2]

**what=full limit=1024 mix=wafull grow=objects set=cap512** (5) before 6.7 [6..6.9] · ceiling 424 · apps 6 · waApps 6 · heldBefore 425 [425..428] · refusedAt 5 · growersEnded ["V8"]×5 · growerMb 294 [0..303] · innocentBy {}×5 · lostTo {}×5 · calls 557 [527..566] · p99 48 [47.4..49] · growP99 52.2 [51.5..52.9] · ms 1487 [1026..1601] · top 579 [574..591] · room 445 [433..450] · lateMax 9.5 [9..10.3] · late99 0.5 [0.3..0.8] · tickMax 0.9 [0.5..1.1] · goneMost 0.2 [0.2..0.3]

**what=full limit=1024 mix=wafull grow=two set=cap512** (5) before 6.7 [5.9..7.4] · ceiling 424 · apps 6 · waApps 6 · heldBefore 425 [423..429] · refusedAt 4 · growersEnded ["last","last"]×1, ["watch","last"]×2, ["last","watch"]×2 · growerMb 554 [502..563] · innocentBy {}×5 · byLast 1 [1..2] · lostTo {}×5 · calls 380 [374..381] · p99 49.2 [48.3..51.5] · growP99 49.8 [49.4..50.4] · ms 342 [301..344] · top 783 [755..819] · room 241 [205..269] · lateMax 9 [8.7..10.5] · late99 0.1 [0.1..0.3] · tickMax 1.4 [1.3..2.2] · goneMost 37.4 [30.1..42.3]

**what=full limit=1024 mix=wa grow=typed set=cap512** (5) before 7.1 [6..7.4] · ceiling 424 · apps 13 [12..13] · waApps 4 · idle 9 [8..9] · heldBefore 418 [407..419] · growersEnded ["watch"]×5 · growerMb 518 [516..542] · innocentBy {}×5 · lostTo {}×5 · calls 285 [281..288] · p99 48.6 [47.7..49.6] · growP99 49.1 [48.1..49.7] · ms 304 [287..368] · top 661 [660..687] · room 363 [337..364] · stops 9 [8..9] · lateMax 9.5 [8.4..11.5] · late99 0.6 [0.1..0.8] · tickMax 1.7 [1.5..5.7] · goneMost 36.8 [31.9..37.4]

**what=full limit=1024 mix=wa grow=two set=cap512** (5) before 6.7 [6.2..7.7] · ceiling 424 · apps 13 · waApps 4 · idle 9 · heldBefore 418 [418..419] · growersEnded ["last","watch"]×3, ["watch","last"]×2 · growerMb 550 [519..571] · innocentBy {}×5 · byLast 1 · lostTo {}×5 · calls 190 [190..191] · p99 51.1 [48.2..54.2] · growP99 51 [50.3..51.4] · ms 349 [325..361] · top 777 [696..832] · room 247 [192..328] · stops 9 · lateMax 9.8 [8.9..11.7] · late99 0.9 [0.2..1.3] · tickMax 2.3 [1.9..2.5] · goneMost 35.2 [34.4..40.8]

**what=full limit=2048 mix=wafull grow=typed set=changed** (5) before 7.2 [5.7..7.2] · ceiling 1536 · apps 22 · waApps 22 · heldBefore 1577 [1574..1579] · refusedAt 21 · growersEnded ["watch"]×4, ["last"]×1 · growerMb 410 [378..412] · innocentBy {}×5 · byLast 0 [0..1] · lostTo {}×5 · calls 1964 [1953..1973] · p99 50.6 [50.4..50.9] · growP99 49.2 [49..49.8] · ms 313 [282..317] · top 1842 [1804..1843] · room 206 [205..244] · lateMax 14.9 [12.5..15.4] · late99 0.6 [0.3..1] · tickMax 1.8 [1.8..1.9] · goneMost 30.3 [29.1..33.5]

**what=full limit=2048 mix=wafull grow=objects set=changed** (5) before 6.9 [6.1..7.2] · ceiling 1536 · apps 22 · waApps 22 · heldBefore 1577 [1575..1580] · refusedAt 21 · growersEnded ["V8"]×5 · growerMb 300 [0..309] · innocentBy {}×5 · lostTo {}×5 · calls 2610 [2396..2624] · p99 50.9 [50.1..51.2] · growP99 56 [54.2..57.4] · ms 2511 [1764..2554] · top 1746 [1738..1750] · room 302 [298..310] · lateMax 14.2 [12.9..15.1] · late99 0.7 [0.7..1.4] · tickMax 2.3 [1.5..3.3] · goneMost 0.2 [0.2..0.3]

**what=full limit=2048 mix=wafull grow=two set=changed** (5) before 7.2 [6.4..7.5] · ceiling 1536 · apps 22 · waApps 22 · heldBefore 1578 [1574..1578] · refusedAt 20 · growersEnded ["last","watch"]×2, ["watch","last"]×3 · growerMb 426 [410..442] · innocentBy {}×5 · byLast 1 · lostTo {}×5 · calls 1872 [1862..1884] · p99 51.2 [50.7..51.7] · growP99 52.7 [51.5..54] · ms 350 [338..362] · top 1819 [1812..1854] · room 229 [194..236] · lateMax 13.5 [11.8..15.7] · late99 0.7 [0.1..1.7] · tickMax 2.2 [2.1..3] · goneMost 33.2 [29.2..33.5]

**what=full limit=2048 mix=wa grow=typed set=changed** (5) before 7 [6.6..7.4] · ceiling 1536 · apps 50 · waApps 14 · idle 36 · heldBefore 1535 [1534..1536] · growersEnded ["watch"]×5 · growerMb 409 [392..427] · innocentBy {}×5 · lostTo {}×5 · calls 1211 [1210..1214] · p99 50.8 [50.3..51.1] · growP99 51.9 [50.2..54.6] · ms 316 [301..322] · top 1589 [1582..1596] · room 459 [452..466] · stops 19 [17..20] · lateMax 14.4 [11.6..16] · late99 0.7 [0.5..1.1] · tickMax 3 [2.4..3.1] · goneMost 32.5 [29.8..33.8]

**what=full limit=2048 mix=wa grow=two set=changed** (5) before 7.2 [6.6..7.5] · ceiling 1536 · apps 50 [49..50] · waApps 14 · idle 36 [35..36] · heldBefore 1533 [1523..1535] · growersEnded ["watch","watch"]×5 · growerMb 420 [409..435] · innocentBy {}×5 · lostTo {}×5 · calls 1130 [1121..1136] · p99 50.6 [50.4..50.7] · growP99 56.3 [52.5..57.9] · ms 381 [362..385] · top 1629 [1627..1636] · room 419 [412..421] · stops 36 [32..36] · lateMax 13.6 [11.1..13.9] · late99 0.5 [0.4..1.3] · tickMax 5.5 [3..6.5] · goneMost 37.1 [35.9..38.7]

**what=full limit=2048 mix=wafull grow=typed set=cap512** (5) before 7.3 [7..7.5] · ceiling 1448 · apps 21 [20..21] · waApps 21 [20..21] · heldBefore 1505 [1437..1506] · refusedAt 20 [19..20] · growersEnded ["last"]×5 · growerMb 406 [378..442] · innocentBy {}×5 · byLast 1 · lostTo {}×5 · calls 1863 [1784..1868] · p99 50.9 [50.3..51.7] · growP99 49.6 [49.2..50.8] · ms 298 [283..343] · top 1760 [1732..1768] · room 288 [281..316] · lateMax 14.4 [13..15.1] · late99 0.8 [0.1..1.4] · tickMax 2.3 [1.7..2.5] · goneMost 29.6 [28.5..32.9]

**what=full limit=2048 mix=wafull grow=objects set=cap512** (5) before 7.4 [7..7.7] · ceiling 1448 · apps 21 · waApps 21 · heldBefore 1504 [1501..1509] · refusedAt 20 · growersEnded ["V8"]×5 · growerMb 300 [0..300] · innocentBy {}×5 · lostTo {}×5 · calls 2468 [2279..2495] · p99 50.5 [49.9..51.2] · growP99 54.5 [53.5..54.9] · ms 2423 [1785..2530] · top 1667 [1666..1673] · room 381 [375..382] · lateMax 13.4 [11.5..16.3] · late99 0.6 [0.6..1.5] · tickMax 1.4 [1.1..3.5] · goneMost 0.3 [0.2..0.3]

**what=full limit=2048 mix=wafull grow=two set=cap512** (5) before 7.5 [6.2..7.5] · ceiling 1448 · apps 21 · waApps 21 · heldBefore 1505 [1500..1508] · refusedAt 19 · growersEnded ["last","last"]×5 · growerMb 456 [431..472] · innocentBy {}×5 · byLast 2 · lostTo {}×5 · calls 1789 [1783..1805] · p99 50.5 [50.2..51] · growP99 52.3 [51..54.6] · ms 388 [366..399] · top 1762 [1737..1799] · room 286 [249..311] · lateMax 13.4 [13.1..15.2] · late99 0.6 [0.1..2.7] · tickMax 2.9 [2..3.5] · goneMost 35.8 [32.4..39.5]

**what=full limit=2048 mix=wa grow=typed set=cap512** (5) before 6.7 [6.4..7.4] · ceiling 1448 · apps 48 [47..48] · waApps 13 · idle 35 [34..35] · heldBefore 1446 [1434..1447] · growersEnded ["watch"]×5 · growerMb 540 [529..558] · innocentBy {}×5 · lostTo {}×5 · calls 1149 [1140..1153] · p99 51.3 [50.2..51.5] · growP99 50.5 [50.1..50.9] · ms 442 [436..469] · top 1501 [1494..1503] · room 547 [545..554] · stops 28 [27..29] · lateMax 13.5 [12.7..14.8] · late99 0.8 [0.2..1.2] · tickMax 3.1 [2.4..3.8] · goneMost 42.3 [38.4..45.2]

**what=full limit=2048 mix=wa grow=two set=cap512** (5) before 7.2 [5.8..7.7] · ceiling 1448 · apps 48 [47..48] · waApps 13 · idle 35 [34..35] · heldBefore 1443 [1434..1447] · growersEnded ["watch","watch"]×5 · growerMb 538 [521..554] · innocentBy {}×5 · lostTo {}×5 · calls 1057 [1053..1062] · p99 51 [50.7..51.4] · growP99 55.5 [53.8..60.9] · ms 517 [509..533] · top 1713 [1664..1752] · room 335 [296..384] · stops 35 · lateMax 14.1 [12.9..16] · late99 0.8 [0.3..1.3] · tickMax 5.2 [3.1..7.1] · goneMost 49.2 [45.4..53.9]

**what=replace app=wa work=keeps keep=200 listener=true set=changed at=300 secs=240 limit=6000** (5) rss50 365 [364..365] · rssMost 371 [369..372] · heldMost 379 [377..380] · calls 16576 [16536..16693] · lostTo {}×5 · p50 6.9 [6.6..7.1] · p99 11.3 [10.6..11.6] · most 20 [19.3..21.5] · swapCalls 68 [63..72] · swapP99 606 [603..633] · swapMost 606 [603..633] · by.replaced 4 · swaps 4 · swapEnds.replaced 4 · ready 205 [202..221] · drained 218 [213..236] · both 506 [503..508] · starts 1 · awayTimes 4 · awayMost 1.3 [0.9..1.7] · awaySum 4.2 [3.6..5.1] · copies 1 · top 379 [377..380] · room 5621 [5620..5623] · lateMax 9.6 [8.7..10.9] · late99 0.1 [0.1..0.2] · tickMax 4.2 [3.5..5.1] · goneMost 20.9 [16.1..22.4]

**what=replace app=wa work=keeps keep=200 listener=true set=cap512 at=400 secs=240 limit=6000** (5) rss50 371 [367..386] · rssMost 400 [400..400] · heldMost 408 [406..414] · calls 16692 [16602..16827] · lostTo {}×5 · p50 6.8 [6.5..7.1] · p99 11.2 [11.1..11.5] · most 598 [597..619] · swapCalls 36 [16..40] · swapP99 566 [555..596] · swapMost 566 [555..596] · by.replaced 2 [1..2] · swaps 2 [1..2] · swapEnds.replaced 2 [1..2] · ready 196 [193..204] · drained 210 [203..215] · both 535 [534..535] · starts 1 · awayTimes 2 [1..2] · awayMost 1.3 [1.1..1.7] · awaySum 2.1 [1.1..3] · copies 1 · top 408 [406..414] · room 5592 [5586..5594] · lateMax 9.3 [9.2..10.7] · late99 0.1 [0.1..0.1] · tickMax 4 [3.9..4.8] · goneMost 17.5 [16.7..18.4]

**what=replace app=g12-ascii work=keeps keep=200 set=changed at=300 secs=240 limit=6000** (5) rss50 365 [363..366] · rssMost 377 [376..379] · heldMost 425 [424..433] · calls 16692 [16664..16696] · lostTo {}×5 · p50 6.5 [6.5..6.5] · p99 10.2 [10.1..10.3] · most 23 [21.1..24.6] · swapCalls 88 [88..92] · swapP99 700 [685..760] · swapMost 700 [685..760] · by.replaced 4 · swaps 4 · swapEnds.replaced 4 · ready 309 [295..312] · drained 312 [295..320] · both 531 [529..537] · starts 1 · top 425 [424..433] · room 5575 [5567..5576] · lateMax 15.5 [13.3..21.9] · late99 0.1 [0.1..0.2] · tickMax 9.1 [7.3..9.7] · goneMost 22.8 [21.7..24.2]

**what=replace app=wa work=keeps keep=280 listener=true set=cap512 at=400 secs=240 limit=6000** (5) rss50 443 [442..443] · rssMost 458 [456..458] · heldMost 471 [469..472] · calls 16596 [16568..16608] · lostTo {}×5 · p50 6.5 [6.4..6.5] · p99 10.7 [10.6..10.8] · most 21.4 [20.5..21.7] · swapCalls 90 [84..92] · swapP99 961 [949..968] · swapMost 961 [949..968] · by.replaced 4 · swaps 4 · swapEnds.replaced 4 · ready 269 [262..278] · drained 284 [277..293] · both 591 [590..591] · starts 1 · awayTimes 4 · awayMost 1.4 [1.3..3.6] · awaySum 5.1 [4.9..7.6] · copies 1 · top 471 [469..472] · room 5529 [5528..5531] · lateMax 28.8 [25.7..34.1] · late99 0.1 [0.1..0.2] · tickMax 4.7 [4.5..5.7] · goneMost 32.5 [30.9..35.2]

**what=replace app=bare work=keeps keep=240 set=changed at=300 secs=240 limit=6000** (5) rss50 368 [368..369] · rssMost 384 [384..384] · heldMost 349 [335..350] · calls 16844 [16741..16932] · lost 0 [0..4] · lostTo.watch 4 in 2 · p50 5.8 [5.8..5.9] · p99 7.8 [7.6..7.9] · most 703 [16.8..706] · swapCalls 30 [24..32] · swapP99 694 [683..710] · swapMost 694 [683..710] · lostServer 0 [0..4] · ended 2 [0..3] · by.replaced 4 [3..4] · by.watch 2 [1..3] in 4 · endMb 384 [384..384] (none in 1) · swaps 4 · swapEnds.replaced 4 [3..4] · ready 55.4 [47.8..56.1] · drained 96.3 [71.1..106] · both 451 [445..451] · starts 2 [1..4] · top 349 [335..350] · room 5651 [5650..5665] · lateMax 6.7 [6.6..6.8] · late99 0.1 [0.1..0.1] · tickMax 1.8 [1.6..2.3] · goneMost 19.3 [14.7..20.8] · lostTo {}×3 in 3 · swapEnds.watch 1 in 1

**what=replace app=g12-ascii work=keeps keep=260 set=cap512 at=400 secs=240 limit=6000** (5) rss50 431 [430..432] · rssMost 441 [440..442] · heldMost 506 [505..507] · calls 16864 [16860..16889] · lostTo {}×5 · p50 5.9 [5.8..5.9] · p99 7.9 [7.8..8.1] · most 738 [17..773] · swapCalls 76 [68..76] · swapP99 706 [703..789] · swapMost 706 [703..789] · by.replaced 4 · swaps 4 · swapEnds.replaced 4 · ready 204 [203..225] · drained 204 [203..232] · both 608 [607..610] · starts 1 · top 506 [505..507] · room 5494 [5493..5495] · lateMax 12.8 [10.5..27.7] · late99 0.1 [0.1..0.1] · tickMax 5.7 [5.6..6] · goneMost 19.5 [18.7..20.7]

**what=all-app limit=2048 app=wa-calm set=cap512 at=400 minutes=25** (5) calls 1459 [1458..1460] · lostTo {}×5 · p50 27.3 [27.1..28] · p99 37.5 [34.9..42] · most 456 [338..613] · by {}×5 · swapEnds {}×5 · starts 1 · copies 1

**what=all-app limit=2048 app=wa-busy set=cap512 at=400 minutes=25** (5) calls 63529 [58125..68893] · lostTo {}×5 · over1 0 [0..1] · p50 15.2 [13.8..17.8] · p99 534 [490..557] · most 984 [807..1128] · swapCalls 100 [80..111] · swapP99 457 [414..474] · swapMost 457 [414..551] · by.replaced 4 [3..4] · swaps 4 [3..4] · swapEnds.replaced 4 [3..4] · ready 372 [254..617] · drained 602 [577..790] · both 598 [543..601] · noRoom 0 [0..1] · starts 1 · awayTimes 4 [3..4] · awayMost 5 [2.7..6.5] · awaySum 8.4 [6..15.4] · copies 1

**what=all-app limit=2048 app=large set=cap512 at=400 minutes=25** (5) calls 91176 [79552..102403] · lostTo {}×5 · p50 13.6 [12.8..16] · p99 277 [217..356] · most 719 [483..862] · by.stopped 3 [2..5] · swapEnds {}×5 · starts 4 [3..6] · waited 0 [0..1] · waitedMost 63.4 (none in 4)

**what=all-app limit=2048 app=bare set=cap512 at=400 minutes=25** (5) calls 87438 [76628..97953] · lostTo {}×5 · p50 13.9 [13..16] · p99 258 [225..303] · most 488 [398..681] · by.stopped 3 [1..4] in 4 · swapEnds {}×5 · starts 3 [1..5] · waited 0 [0..1] · waitedMost 68.5 (none in 4) · by {}×1 in 1

**what=all-app limit=2048 app=sleeper set=cap512 at=400 minutes=25** (5) calls 9969 [9960..9973] · lostTo {}×5 · p50 27.6 [27.4..28.4] · p99 158 [135..206] · most 533 [369..691] · by.stopped 1063 [1039..1212] · swapEnds {}×5 · starts 1095 [1071..1244] · waited 4 [2..6] · waitedMost 412 [254..472]

**what=all-app limit=2048 app=grower set=cap512 at=400 minutes=25** (5) calls 9 · lost 9 · lostTo.watch 2 · lostTo.V8 7 · lostServer 4 [2..5] · ended 9 · by.watch 2 · by.V8 7 · endMb 542 [536..582] · swaps 1 [0..1] · swapEnds {}×2 in 2 · ready 105 [94.2..115] (none in 2) · drained 148 [145..151] (none in 2) · both 599 [588..601] (none in 2) · noRoom 3 [2..6] · starts 9 · by.stopped 1 in 3 · swapEnds.watch 1 in 3

**what=all limit=2048 set=cap512 at=400 minutes=25** (5) held50 1235 [1200..1237] · held99 1652 [1629..1725] · lostCallers 9 · lostServer 4 [2..5] · endedBy.watch 2 · endedBy.V8 7 · lastTook {}×5 · large.asked 8 · large.ok 8 · large.waitP50 65.5 [60.1..72.9] · large.waitMost 75.4 [66.3..120] · large.took 5160 [4324..6602] · small.asked 8 · small.ok 8 · small.waitP50 64.7 [61.3..73.2] · small.waitMost 74.6 [64.6..123] · small.took 457 [382..598] · two.asked 16 · two.ok 16 · two.waitP50 5065 [3920..6214] · two.waitMost 6211 [4672..7212] · two.took 5334 [4380..6911] · top 1928 [1926..1948] · room 120 [100..122] · stops 1067 [1045..1220] · lateMax 32 [25.4..36.3] · late99 1.7 [1.3..2.1] · tickMax 36.1 [26.1..45] · goneMost 72.7 [58.3..148]

**what=all-app limit=2048 app=wa-calm set=changed at=300 minutes=25** (5) calls 1459 [1459..1460] · lostTo {}×5 · p50 27.2 [27.2..27.3] · p99 36.1 [35.5..37.2] · most 512 [364..520] · by {}×5 · swapEnds {}×5 · starts 1 · copies 1

**what=all-app limit=2048 app=wa-busy set=changed at=300 minutes=25** (5) calls 63775 [63460..68645] · lostTo {}×5 · p50 15.4 [14..16] · p99 502 [444..526] · most 930 [839..947] · swapCalls 437 [417..532] · swapP99 450 [440..460] · swapMost 482 [452..535] · by.replaced 21 [19..23] · swaps 21 [19..23] · swapEnds.replaced 21 [19..23] · ready 412 [313..506] · drained 621 [598..808] · both 468 [457..483] · noRoom 0 [0..1] · starts 1 · awayTimes 21 [19..23] · awayMost 10.3 [7.8..13.4] · awaySum 64.9 [47.8..67.5] · copies 1

**what=all-app limit=2048 app=large set=changed at=300 minutes=25** (5) calls 91573 [89685..100181] · lostTo {}×5 · p50 13.2 [12.4..13.6] · p99 251 [220..336] · most 596 [481..876] · swapCalls 520 [423..548] · swapP99 271 [241..371] · swapMost 306 [266..583] · by.replaced 18 [15..19] · by.stopped 6 [1..10] · swaps 18 [15..19] · swapEnds.replaced 18 [15..19] · ready 383 [295..484] · drained 523 [418..661] · both 489 [476..504] · starts 7 [2..11]

**what=all-app limit=2048 app=bare set=changed at=300 minutes=25** (5) calls 87931 [87298..98193] · lostTo {}×5 · p50 13.9 [12.7..14] · p99 257 [222..260] · most 454 [366..529] · by {}×3 in 3 · swapEnds {}×5 · starts 1 [1..4] · by.stopped 3 [2..3] in 2

**what=all-app limit=2048 app=sleeper set=changed at=300 minutes=25** (5) calls 9974 [9973..9977] · lostTo {}×5 · p50 27.5 [27.4..27.6] · p99 145 [123..152] · most 293 [226..434] · by.stopped 971 [878..999] · swapEnds {}×5 · starts 1003 [910..1031] · waited 2 [0..4] · waitedMost 221 [101..255] (none in 1)

**what=all-app limit=2048 app=grower set=changed at=300 minutes=25** (5) calls 9 · lost 9 · lostTo.watch 2 · lostTo.V8 7 · lostServer 5 [5..6] · ended 9 · by.watch 2 · by.stopped 2 [1..2] · by.V8 7 · endMb 413 [393..445] · swaps 2 [1..2] · swapEnds.watch 2 [1..2] · ready 125 [73..151] · drained 125 [73..205] · both 471 [441..472] · noRoom 0 [0..2] · starts 9

**what=all limit=2048 set=changed at=300 minutes=25** (5) held50 1159 [1156..1172] · held99 1709 [1600..1734] · lostCallers 9 · lostServer 5 [5..6] · endedBy.watch 2 · endedBy.V8 7 · lastTook {}×5 · large.asked 8 · large.ok 8 · large.waitP50 71 [64.6..72.8] · large.waitMost 123 [67.8..169] · large.took 5167 [4195..5318] · small.asked 8 · small.ok 8 · small.waitP50 70.5 [63.3..74.4] · small.waitMost 72.9 [65.3..121] · small.took 407 [351..453] · two.asked 16 · two.ok 16 · two.waitP50 4919 [4015..5021] · two.waitMost 5473 [4473..6120] · two.took 5114 [4301..5347] · top 1921 [1917..1926] · room 127 [122..131] · stops 979 [886..1002] · lateMax 30.1 [26.8..34.2] · late99 1.5 [1.3..1.6] · tickMax 37.6 [28.7..39.7] · goneMost 59.5 [53.6..92.7]

**what=replace app=bare work=mixed set=cap512 at=400 secs=600 limit=6000** (5) rss50 221 [215..226] · rssMost 292 [285..295] · heldMost 244 [237..250] · calls 38764 [38500..39018] · lostTo {}×5 · p50 13 [12.9..13.2] · p99 234 [232..235] · most 252 [249..253] · by {}×5 · swapEnds {}×5 · starts 1 · top 244 [237..250] · room 5756 [5750..5763] · lateMax 7 [6.8..8.4] · late99 0.3 [0.3..0.3] · tickMax 1.2 [1.1..2.4]

**what=replace app=bare work=mixed set=changed at=300 secs=600 limit=6000** (5) rss50 216 [215..219] · rssMost 277 [264..294] · heldMost 230 [211..248] · calls 39407 [38356..39676] · lostTo {}×5 · p50 12.7 [12.7..13.3] · p99 230 [228..236] · most 246 [243..255] · swapCalls 0 [0..13] · swapP99 117 (none in 4) · swapMost 117 (none in 4) · by.replaced 1 in 1 · swaps 0 [0..1] · swapEnds.replaced 1 in 1 · ready 52.5 (none in 4) · drained 119 (none in 4) · both 343 (none in 4) · starts 1 · top 230 [211..248] · room 5770 [5752..5789] · lateMax 7 [6.1..7.7] · late99 0.3 [0.2..0.3] · tickMax 0.9 [0.9..2.3] · goneMost 17.5 (none in 4) · by {}×4 in 4 · swapEnds {}×4 in 4

**what=replace app=g12-ascii work=mixed set=cap512 at=400 secs=600 limit=6000** (5) rss50 282 [281..284] · rssMost 347 [333..357] · heldMost 294 [276..299] · calls 40445 [40189..40508] · lostTo {}×5 · p50 13 [13..13.1] · p99 218 [214..219] · most 287 [258..293] · by {}×5 · swapEnds {}×5 · starts 1 · top 294 [276..299] · room 5706 [5701..5724] · lateMax 13.8 [13.2..14.7] · late99 0.3 [0.3..0.3] · tickMax 1 [1..1.6]

**what=replace app=g12-ascii work=mixed set=changed at=300 secs=600 limit=6000** (5) rss50 256 [251..261] · rssMost 299 [286..305] · heldMost 345 [321..364] · calls 35668 [35489..35769] · lostTo {}×5 · p50 14.1 [14..15.4] · p99 254 [252..284] · most 344 [298..384] · swapCalls 82 [26..100] · swapP99 298 [274..373] · swapMost 298 [274..373] · by.replaced 3 [1..4] · swaps 3 [1..4] · swapEnds.replaced 3 [1..4] · ready 303 [287..313] · drained 389 [355..562] · both 471 [443..477] · starts 1 · top 345 [321..364] · room 5655 [5636..5679] · lateMax 14.5 [14..15] · late99 0.5 [0.5..0.6] · tickMax 8.3 [7.7..9.5] · goneMost 16.3 [12.4..19.6]

**what=replace app=wa work=mixed listener=true set=cap512 at=400 secs=600 limit=6000** (5) rss50 328 [322..342] · rssMost 399 [390..400] · heldMost 408 [402..424] · calls 27845 [27219..28164] · lostTo {}×5 · p50 13.6 [13..14.4] · p99 506 [424..508] · most 556 [538..616] · swapCalls 22 [22..29] · swapP99 423 [413..566] · swapMost 423 [413..566] · by.replaced 1 · swaps 1 · swapEnds.replaced 1 · ready 203 [202..210] · drained 576 [264..588] · both 541 [539..556] · starts 1 · awayTimes 1 · awayMost 2.1 [1..3.1] · awaySum 2.1 [1..3.1] · copies 1 · top 408 [402..424] · room 5592 [5576..5598] · lateMax 14.1 [9.3..17.6] · late99 0.3 [0.3..0.5] · tickMax 5.5 [4.6..8.1] · goneMost 24.4 [23.5..31.1]

**what=replace app=wa work=mixed listener=true set=changed at=300 secs=600 limit=6000** (5) rss50 272 [269..273] · rssMost 309 [304..314] · heldMost 318 [309..337] · calls 28207 [28037..28319] · lostTo {}×5 · p50 13.4 [13.3..13.9] · p99 496 [437..501] · most 582 [488..621] · swapCalls 136 [127..165] · swapP99 419 [414..440] · swapMost 425 [421..440] · by.replaced 6 [6..8] · swaps 6 [6..8] · swapEnds.replaced 6 [6..8] · ready 225 [213..237] · drained 575 [570..579] · both 464 [446..474] · starts 1 · awayTimes 6 [6..8] · awayMost 3.4 [2.5..6.8] · awaySum 12.5 [10.7..23.3] · copies 1 · top 318 [309..337] · room 5682 [5663..5691] · lateMax 10.3 [8.7..11.4] · late99 0.4 [0.4..0.4] · tickMax 6.2 [5.4..8] · goneMost 30.2 [24.6..42.2]

**what=replace app=wa work=mixed listener=true set=changed at=1000000000 secs=600 limit=6000** (5) rss50 323 [313..333] · rssMost 375 [372..377] · heldMost 326 [324..329] · calls 26869 [26817..27651] · lost 2 [2..4] · lostTo.watch 2 [2..4] · p50 14 [13.8..15.3] · p99 513 [510..520] · most 650 [609..659] · lostServer 2 [2..4] · ended 1 · by.watch 1 · endMb 386 [385..389] · swapEnds {}×5 · starts 2 · awayTimes 1 · awayMost 229 [225..290] · awaySum 229 [225..290] · copies 1 · top 326 [324..329] · room 5674 [5671..5676] · lateMax 11.8 [10.1..12.9] · late99 0.4 [0.3..0.5] · tickMax 1.2 [1.2..1.4] · goneMost 38.7 [35.3..41.5]

**what=replace app=wa work=churn listener=true set=changed at=300 secs=120 limit=1024** (5) rss50 323 [321..325] · rssMost 355 [353..358] · heldMost 348 [342..367] · calls 38274 [37976..40197] · lostTo {}×5 · p50 23.9 [22.5..24.1] · p99 42.4 [41.4..42.8] · most 67.7 [59.9..73] · swapCalls 218 [206..222] · swapP99 51.9 [47.8..56.2] · swapMost 52.9 [49..57] · by.replaced 2 · swaps 2 · swapEnds.replaced 2 · ready 273 [268..289] · drained 316 [302..320] · both 467 [451..484] · starts 1 · awayTimes 2 · awayMost 2 [1.6..8.7] · awaySum 3.3 [2.7..11.7] · copies 1 · top 348 [342..367] · room 676 [657..682] · lateMax 11 [10.5..12.8] · late99 0.7 [0.5..0.9] · tickMax 4.8 [4.2..9.7] · goneMost 23 [20.3..26]

**what=replace app=wa work=churn listener=true set=cap512 at=400 secs=120 limit=1024** (5) rss50 330 [327..331] · rssMost 356 [355..362] · heldMost 308 [307..313] · calls 38483 [37716..40872] · lostTo {}×5 · p50 23.7 [22.1..24.3] · p99 42.9 [41.1..43.4] · most 69.8 [66.4..71.7] · by {}×5 · swapEnds {}×5 · starts 1 · copies 1 · top 308 [307..313] · room 716 [711..717] · lateMax 11 [11..12] · late99 0.6 [0.4..0.7] · tickMax 1.3 [0.9..3.2]

**what=replace app=wa work=mixed listener=true set=changed at=300 secs=120 limit=1024** (5) rss50 266 [262..271] · rssMost 300 [293..306] · heldMost 317 [236..337] · calls 5722 [5633..5754] · lostTo {}×5 · p50 13.7 [13.6..14.1] · p99 409 [405..429] · most 494 [480..536] · swapCalls 26 [0..27] · swapP99 405 [403..420] (none in 1) · swapMost 405 [403..420] (none in 1) · by.replaced 1 in 4 · swaps 1 [0..1] · swapEnds.replaced 1 in 4 · ready 245 [230..250] (none in 1) · drained 543 [315..587] (none in 1) · both 471 [441..479] (none in 1) · starts 1 · awayTimes 1 [0..1] · awayMost 1.5 [0.8..3.2] (none in 1) · awaySum 0.9 [0..3.2] · copies 1 · top 317 [236..337] · room 707 [687..788] · lateMax 11 [9.8..12.4] · late99 0.4 [0.3..0.4] · tickMax 4.5 [0.7..4.8] · goneMost 24.2 [20.2..27.6] (none in 1) · by {}×1 in 1 · swapEnds {}×1 in 1

**what=replace app=wa work=mixed listener=true set=cap512 at=400 secs=120 limit=1024** (5) rss50 276 [270..281] · rssMost 310 [298..318] · heldMost 249 [237..260] · calls 5724 [5431..5753] · lostTo {}×5 · p50 13.7 [13.5..14.1] · p99 413 [411..518] · most 492 [479..544] · by {}×5 · swapEnds {}×5 · starts 1 · copies 1 · top 249 [237..260] · room 775 [764..787] · lateMax 11 [10.3..17] · late99 0.3 [0.3..0.5] · tickMax 0.8 [0.5..1.1]

**what=all-app limit=1024 day=true app=wa-calm set=cap512 at=400 minutes=25** (3) calls 1460 · lostTo {}×3 · p50 27.4 [27.1..27.5] · p99 31.2 [30.3..32.2] · most 403 [339..474] · by {}×3 · swapEnds {}×3 · starts 1 · copies 1

**what=all-app limit=1024 day=true app=inbox set=cap512 at=400 minutes=25** (3) calls 4745 [4738..4809] · lostTo {}×3 · limited 3 [2..3] · p50 26.5 [24..27] · p99 42.8 [40.9..44.3] · most 403 [287..440] · by {}×3 · swapEnds {}×3 · starts 1 · copies 1

**what=all-app limit=1024 day=true app=page set=cap512 at=400 minutes=25** (3) calls 4776 [4747..4784] · lostTo {}×3 · over1 2 [1..10] · over3 0 [0..5] · p50 27.6 [27.5..27.9] · p99 304 [253..350] · most 1342 [1288..4670] · by.stopped 1123 [1049..1389] · swapEnds {}×3 · starts 1124 [1050..1389] · waited 4 [3..10] · waitedMost 1054 [953..4417]

**what=all-app limit=1024 day=true app=steps set=cap512 at=400 minutes=25** (3) calls 722 [722..729] · lostTo {}×3 · over1 1 [0..2] · p50 27.8 [27.8..28.8] · p99 335 [277..392] · most 1293 [680..1448] · by.stopped 267 [246..358] · swapEnds {}×3 · starts 268 [246..359] · waited 83 [47..99] · waitedMost 1205 [604..1361]

**what=all-app limit=1024 day=true app=sleeper set=cap512 at=400 minutes=25** (3) calls 750 · lostTo {}×3 · over1 1 [0..1] · over3 0 [0..1] · p50 83.8 [75.9..91.4] · p99 339 [276..393] · most 1090 [752..4593] · by.stopped 737 [734..741] · swapEnds {}×3 · starts 739 [736..741] · waited 107 [43..112] · waitedMost 1003 [652..4515]

**what=all-app limit=1024 day=true app=pictures fetched set=cap512 at=400 minutes=25** (3) calls 29 [26..29] · lostTo {}×3 · p50 263 [253..277] · p99 456 [387..460] · most 456 [387..460]

**what=all-app limit=1024 day=true app=pictures sent in set=cap512 at=400 minutes=25** (3) calls 28 [24..28] · lostTo {}×3 · limited 1 [0..2] · p50 261 [254..273] · p99 333 [333..352] · most 333 [333..352]

**what=all-app limit=1024 day=true app=a Step of 50 pages set=cap512 at=400 minutes=25** (3) calls 16 · lostTo {}×3 · p50 452 [405..477] · p99 550 [465..686] · most 550 [465..686]

**what=all-app limit=1024 day=true app=ten Steps at once set=cap512 at=400 minutes=25** (3) calls 20 · lostTo {}×3 · over1 20 · p50 1262 [1250..1645] · p99 1306 [1285..1695] · most 1306 [1285..1695]

**what=all limit=1024 day=true set=cap512 at=400 minutes=25** (3) held50 410 [408..412] · held99 451 [447..454] · endedBy {}×3 · lastTook {}×3 · large.asked 2 · large.waitP50 300000 [300000..300000] · large.waitMost 300000 [300000..300000] · small.asked 1 · small.waitP50 300000 [300000..300000] · small.waitMost 300000 [300000..300000] · two.asked 2 · two.waitP50 300000 [300000..300000] · two.waitMost 300000 [300000..300000] · buildsEnded gave up,gave up,gave up,gave up,gave up×3 · top 542 [539..552] · room 482 [472..485] · stops 2110 [2050..2484] · lateMax 154 [116..199] · late99 0.5 [0.2..0.5] · tickMax 3.6 [2.4..4.2] · goneMost 15.8 [14.4..37.5]

**what=all-app limit=1024 day=true app=wa-calm set=changed at=300 minutes=25** (3) calls 1460 · lostTo {}×3 · p50 27.2 [27..27.5] · p99 28.8 [28.7..29.4] · most 314 [307..539] · by {}×3 · swapEnds {}×3 · starts 1 · copies 1

**what=all-app limit=1024 day=true app=inbox set=changed at=300 minutes=25** (3) calls 4812 [4754..4851] · lostTo {}×3 · limited 1 [0..2] · p50 26.5 [25.5..26.9] · p99 42.5 [41.3..46.5] · most 369 [339..538] · swapCalls 1 [1..2] · swapP99 28.5 [18.5..51.6] · swapMost 28.5 [18.5..51.6] · by.replaced 2 [1..2] · swaps 2 [1..2] · swapEnds.replaced 2 [1..2] · ready 214 [211..327] · drained 261 [239..332] · both 470 [451..490] · noRoom 3 [1..6] · starts 1 · awayTimes 2 [1..2] · awayMost 2.1 [1.9..2.7] · awaySum 3 [2.7..3.3] · copies 1

**what=all-app limit=1024 day=true app=page set=changed at=300 minutes=25** (3) calls 4799 [4786..4831] · lostTo {}×3 · p50 27.1 [26.9..27.4] · p99 254 [247..354] · most 430 [337..506] · by.stopped 183 [162..231] · swapEnds {}×3 · starts 183 [163..231] · waited 1 [1..3] · waitedMost 151 [100..201]

**what=all-app limit=1024 day=true app=steps set=changed at=300 minutes=25** (3) calls 740 · lostTo {}×3 · p50 27.3 [27.1..27.6] · p99 78.2 [76.1..93] · most 256 [131..311] · by.stopped 13 [12..15] · swapEnds {}×3 · starts 14 [13..16]

**what=all-app limit=1024 day=true app=sleeper set=changed at=300 minutes=25** (3) calls 750 · lostTo {}×3 · p50 76.9 [75.8..92.6] · p99 116 [95.9..145] · most 280 [131..304] · by.stopped 528 [527..607] · swapEnds {}×3 · starts 537 [533..612] · waited 2 [0..3] · waitedMost 203 [201..203] (none in 1)

**what=all-app limit=1024 day=true app=pictures fetched set=changed at=300 minutes=25** (3) calls 27 [27..28] · lostTo {}×3 · p50 263 [261..275] · p99 411 [400..481] · most 411 [400..481] · swapCalls 0 [0..3] · swapP99 339 (none in 2) · swapMost 339 (none in 2)

**what=all-app limit=1024 day=true app=pictures sent in set=changed at=300 minutes=25** (3) calls 25 [24..25] · lostTo {}×3 · limited 0 [0..1] · p50 257 [249..270] · p99 325 [323..349] · most 325 [323..349] · swapCalls 1 [0..3] · swapP99 319 [280..319] (none in 1) · swapMost 319 [280..319] (none in 1)

**what=all-app limit=1024 day=true app=a Step of 50 pages set=changed at=300 minutes=25** (3) calls 16 · lostTo {}×3 · p50 400 [395..461] · p99 438 [416..502] · most 438 [416..502]

**what=all-app limit=1024 day=true app=ten Steps at once set=changed at=300 minutes=25** (3) calls 20 · lostTo {}×3 · over1 20 · p50 1351 [1235..1517] · p99 1413 [1278..1577] · most 1413 [1278..1577]

**what=all limit=1024 day=true set=changed at=300 minutes=25** (3) held50 507 [506..508] · held99 523 [523..524] · endedBy {}×3 · lastTook {}×3 · large.asked 2 · large.waitP50 300000 [300000..300000] · large.waitMost 300000 [300000..300000] · small.asked 1 · small.waitP50 300000 [300000..300000] · small.waitMost 300000 [300000..300000] · two.asked 2 · two.waitP50 300000 [300000..300000] · two.waitMost 300000 [300000..300000] · buildsEnded gave up,gave up,gave up,gave up,gave up×3 · top 605 [593..609] · room 419 [415..431] · stops 724 [701..853] · lateMax 132 [104..222] · late99 0.1 [0.1..0.1] · tickMax 5.1 [4..5.4] · goneMost 19.9 [18.9..36.3]


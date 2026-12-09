# JOIN Cycling (join.cc): state as of December 2026

Researched 9 December 2026. Most sources are JOIN's own pages and blog. The help centre (help.join.cc) returned HTTP 403, so help-article content below comes only from search-result snippets and is marked as such. I found no hands-on DC Rainmaker, Bikeradar editorial or Cycling Weekly review from 2025-2026. The Bikeradar page found is a paid "advertising feature". Several JOIN blog pages show a metadata date of 7 Dec 2026 alongside an older byline. This looks like a site-wide republish, so these notes use the byline date.

## Plan structure: goals, session mix, periodisation, recovery, taper

### Takeaway
JOIN groups goals into three categories: Build, Improve (for example sprint, climbing, speed, endurance) and Peak/Cycling Events (an event database plus custom events such as gran fondo, crit, beach race and century). It works backwards from the goal date to build the plan. JOIN publishes almost nothing about how phases, recovery weeks or tapers work inside the plan. Users have long described it as a black box.

### Cited Findings
- Goals are split into three categories: Build ("boosting your fitness and laying a solid foundation"), Improve (specific aspects such as sprinting and climbing) and Peak (peak fitness for key events). The goal preview shows the weekly structure against your availability and your predicted Level. Byline date 3 Jun 2024. — [JOIN: goal classification](https://join.cc/cycling-tips/goal-classification)
- The training-plans page lists Build, Improve and Peak Performance. Named plans include "Conditie opbouwen" (a 3-month endurance plan that is "polarized", with endurance rides and some hard sessions), Crit race (sprinting and explosiveness, plus endurance and tempo) and Beach race. Improve plans target speed, endurance or climbing. Event types include gran fondo, century and high-level racing, and linked events include Maratona dles Dolomites and La Marmotte. — [JOIN training plans](https://join.cc/training-plans)
- The "Improve long climbs" goal is for climbs longer than 8 minutes and aims to build "a high FTP and VO2max". No session mix or duration is published. — [JOIN: Improve long climbs](https://join.cc/training-goals/improve-long-climbs)
- On pricing, the single plan includes an "extensive event database with level and event matching", "goal selection with subgoals" and "progress prediction". — [JOIN pricing](https://join.cc/pricing)
- You can select a cycling event from an extensive database or create your own goal, and JOIN suggests the best workouts to reach it. — [App Store listing](https://apps.apple.com/us/app/id1167933055)
- A user wrote that "the engine works backward from an event or goal date to build the schedule" (Oct 2022). Another user said they could only see about a week ahead and couldn't tell when a Build-type block would come, calling long-term planning "a complete black box" (Nov 2021). These are older opinions. — [TrainerRoad forum, JOIN thread](https://www.trainerroad.com/forum/t/join-cycling-app/62908.md?page=2)
- Since the new JOIN Plan web dashboard (28 Sep 2026), the Calendar shows "all scheduled workouts through the end of your current plan". This partly answers the old one-week-visibility complaint. — [JOIN: Meet the New JOIN Plan](https://join.cc/cycling-tips/meet-the-new-join-plan-your-complete-training-picture)
- On post-goal recovery, a JOIN blog/Strava post from 23 Oct 2026, "Just finished your big goal? Ease off first", says a few easy weeks won't erase fitness. — [JOIN Strava club](https://www.strava.com/clubs/join-cycling)
- Special plans: "Tour de JOIN" (4-26 Jul 2026) trains several zones including Strength. There is also a Vuelta-linked plan (Aug 2026). — [JOIN: Tour de JOIN](https://join.cc/cycling-tips/welcome-to-tour-de-join); [JOIN Strava club](https://www.strava.com/clubs/join-cycling)

### Inferences
- The goal model is coarse: a category, then a specific goal, then optional subgoals or events. Individual goals such as "long climbs" mostly bias the intensity mix (FTP/VO2 versus sprint/anaerobic versus endurance). Nothing public shows explicit phases (base, build, peak) or fixed recovery-week cycles. Recovery appears to come mainly from readiness-driven daily adaptation rather than scheduled 3:1 or 2:1 blocks.
- A taper before events is very likely, given "Peak" plans and planning backwards from the event date, but JOIN does not document its length or shape.

### Gaps
- No public list of every goal or subgoal. I found no confirmation of named "time trial" or "short climbs" goals, though JOIN's marketing mentions improving sprint and climbing.
- Not documented: phase structure, recovery-week frequency, taper length or shape, and how subgoals change the session mix.

## Daily adaptation: inputs and responses

### Takeaway
JOIN adapts on four inputs it names: ride data (power or HR), post-ride RPE and completion feedback, a daily Readiness score (soreness plus recovery, pre-estimated from training load and adjustable by the user), and availability. In 2026 it added automatic wearable recovery inputs from Oura (Aug 2026) and WHOOP (Oct 2026). Garmin readiness can only be applied by hand because of API limits. Readiness changes the type, duration or intensity of the day's session. A "Sick or Injured" response inserts two rest days and then rebuilds the plan.

### Cited Findings
- Ongoing adjustments are driven by workout data, post-workout RPE, the daily Readiness score and availability. — [JOIN: How JOIN works](https://join.cc/how-join-works/); [Roadman Cycling, Best Cycling Training Apps 2026 (reviewed 31 Aug 2026)](https://roadmancycling.com/best/best-cycling-training-apps)
- Readiness is "your daily check-in with your body", based on "how sore your muscles feel, and how well recovered you are". JOIN pre-fills an estimate from recent training, which the user can change. JOIN then adjusts "the type, duration, or intensity of your session" (10 Apr 2026). Wearables such as Garmin, Oura, WHOOP and Fitbit "should complement your own feeling, not replace it". — [JOIN: Train smarter with Readiness](https://join.cc/cycling-tips/train-smarter-with-readiness-optimize-every-ride)
- Oura integration (26-27 Aug 2026): the daily Oura Readiness Score becomes part of JOIN Readiness. The help centre (search snippet only) maps Oura 0-59 to JOIN 0-40, Oura "Fair" (60-69) to 40-50, and higher scores to 50-100. The user can still override. — [JOIN blog index](https://join.cc/cycling-tips); [help.join.cc article (snippet)](https://help.join.cc/hc/en-150/articles/22558409565329-How-should-I-use-my-Whoop-Oura-Garmin-or-Fitbit-in-combination-with-the-Readiness-and-Recovery-Score-in-JOIN)
- WHOOP integration (7 Oct 2026): JOIN "picks up your latest Recovery score". On low recovery "JOIN can dial the session back", and high recovery can allow a harder workout "when timing fits". The user can adjust the score and the plan re-adapts. — [JOIN: WHOOP now connects to JOIN Readiness](https://join.cc/cycling-tips/train-on-how-recovered-you-really-are-whoop-now-connects-to-join-readiness)
- Garmin: "deeper integration is limited due to Garmin API restrictions", so users apply the Garmin Training Readiness score by hand. Fitbit is also manual (help-centre snippet, so this may predate later changes). — [help.join.cc (snippet)](https://help.join.cc/hc/en-150/articles/22558409565329-How-should-I-use-my-Whoop-Oura-Garmin-or-Fitbit-in-combination-with-the-Readiness-and-Recovery-Score-in-JOIN)
- Post-ride feedback modal (10 Jun 2026): it appears for imported activities from the last 7 days. It asks for effort (RPE) and whether you did the planned session or something extra, and you can mark a ride as an extra activity. A follow-up on 15 Jul 2026 ("Never miss your training feedback again") added reminders, with a red dot on Home for missing feedback. — [JOIN: Feedback in seconds](https://join.cc/cycling-tips/feedback-in-seconds.-a-smarter-plan-right-away.); [JOIN blog index](https://join.cc/cycling-tips); [JOIN: Readiness](https://join.cc/cycling-tips/train-smarter-with-readiness-optimize-every-ride)
- Extra or unplanned rides such as club spins are factored into the plan, according to testimonials. — [join.cc home](https://join.cc); [JOIN training plans](https://join.cc/training-plans)
- Adaptive training "adjusts to changes in availability, skipped workouts, and shuffled workouts". — [JOIN pricing](https://join.cc/pricing)
- Illness (17 Oct 2025): choose "Sick or Injured" when JOIN asks how the day went. JOIN schedules two rest days and adjusts the plan. When Readiness shows you are ready again, JOIN "rebuilds your plan and adjusts your workload based on your time off". — [JOIN: Pause, don't quit](https://join.cc/cycling-tips/pause-don-t-quit-how-join-handles-training-when-you-re-sick)
- Fitness is assessed from heart rate, power, perceived effort and training consistency. — [JOIN training plans](https://join.cc/training-plans)

### Inferences
- HRV and sleep reach JOIN only indirectly, through a vendor's composite score (Oura Readiness or WHOOP Recovery). There is no sign that JOIN ingests raw HRV or sleep data.
- Missed sessions are handled by re-planning, not by pushing the calendar back. No catch-up logic is described.

### Gaps
- No published logic for how much a given RPE or readiness value changes duration or intensity.
- Whether Garmin readiness became automatic in late 2026 is unconfirmed. The last available statement says manual only.

## Availability and fitting workouts to time

### Takeaway
Per-day availability (which days and how many hours) has been JOIN's signature feature since at least 2021. Workouts are generated or recalculated to fit each day's time, and changing availability re-plans and, since May 2026, re-syncs to devices automatically. Available hours act as a volume cap. Level gains are tied to hours, and very short slots limit intensity.

### Cited Findings
- Users enter available days and hours, and workouts recalculate when these change. — [JOIN training plans](https://join.cc/training-plans); [join.cc home](https://join.cc)
- Plans adjust to available time and progress, including whether a day is a workout or a rest day. — [join.cc home](https://join.cc)
- Users called per-day availability "great" and said it doubles as a volume indicator. They also said short sessions made it hard to reach sweet-spot intensity because a high level had to be packed into little time (Nov 2021, older). — [TrainerRoad forum](https://www.trainerroad.com/forum/t/join-cycling-app/62908.md?page=2)
- If Level plateaus, "you'll typically need more training hours", and JOIN builds "the most effective plan for your available time". — [JOIN: Your JOIN Level explained (13 Mar 2026)](https://join.cc/cycling-tips/your-join-level-explained-(and-how-to-level-up))
- Auto Export (25 May 2026) pushes every planned workout to the connected device. When you move a session, change availability or take a rest day, or JOIN adjusts after a ride, the device copy updates "within seconds". — [JOIN: Auto Export is live](https://join.cc/cycling-tips/join-plans-it.-your-device-gets-it.-auto-export-is-live)
- Roadman calls JOIN the "clearest schedule-and-readiness option" for riders whose weekly time changes. — [Roadman Cycling 2026](https://roadmancycling.com/best/best-cycling-training-apps)
- Workouts are offered for road, MTB and gravel. — [Google Play listing](https://play.google.com/store/apps/details?id=cc.join.cycling&hl=en)

### Inferences
- The available hours appear to be both a cap and a target, since volume scales with hours. I could not confirm whether JOIN always fills the whole window.
- Long weekend rides follow from having more hours available on those days.

### Gaps
- Not confirmed: whether JOIN always uses all available time, any per-day indoor/outdoor flag, and any long-ride rules (for example, a minimum long ride for gran fondo goals).

## Workout library, science claims, metrics, FTP estimation

### Takeaway
JOIN advertises 400+ workouts "designed by World Tour-level coaches" and "science-backed algorithms" but names no coaches and cites no studies. Its metrics are JOIN Level (0-50), eFTP with automatic FTP-change detection (so FTP tests aren't needed), and, since Sep 2026, Fitness, Fatigue and Form (a CTL/ATL/TSB-style model), a power curve and "power after work" (kJ-based durability).

### Cited Findings
- More than 400 "World Tour" workouts for road, MTB and gravel. — [Google Play listing](https://play.google.com/store/apps/details?id=cc.join.cycling&hl=en)
- "Designed by World Tour-level coaches" and "Science-backed", with no named coaches or studies. Stated results: +14 W FTP in the first 3 months, +24% Level in 3 months, and 82.4% of users reach their goal. No methodology is given. — [join.cc home](https://join.cc); [JOIN training plans](https://join.cc/training-plans)
- JOIN Level runs from 0 to 50. New riders start around 0-5, and 50 means "world-class peak fitness". Inputs are training history, FTP (estimated from "gender, age, and the number of training activities you have completed recently", or an entered FTP or HR threshold) and ongoing workout data. No repeat FTP tests are needed. A power meter is most accurate, but HR works. — [JOIN: Your JOIN Level explained (13 Mar 2026)](https://join.cc/cycling-tips/your-join-level-explained-(and-how-to-level-up))
- Features: eFTP tracking and FTP change detection, workouts by HR and/or power, and an indoor workout player with workout grades. — [JOIN pricing](https://join.cc/pricing)
- The new JOIN Plan web dashboard at plan.join.cc (28 Sep 2026; it was a single-page beta before) has Home (Readiness, today's workout, Fitness/Fatigue, eFTP), Calendar, Performance (power curve from 5 s to 5 h, power after X kJ, records) and Progress (Fitness, Fatigue, Form = Fitness minus Fatigue, Level, eFTP, and projections for where the plan takes you). — [JOIN: Meet the New JOIN Plan](https://join.cc/cycling-tips/meet-the-new-join-plan-your-complete-training-picture)
- Older user criticism: the Level was "vague". One user reverse-engineered it as a function of FTP/kg and CTL, and another feared that even maximum volume might not get them past Level 20 (Jun 2022). — [TrainerRoad forum](https://www.trainerroad.com/forum/t/join-cycling-app/62908.md?page=2)

### Inferences
- The 2026 dashboard closes much of the "no real metrics" gap that experienced users complained about in 2021-22, though JOIN still doesn't publish its formulas.

### Gaps
- No named coaches or published evidence base. I found no "JOIN Score" by that name; "Level" and "Readiness" are the scores.

## Strength training and cross-training

### Takeaway
There is still no strength-training programme as of Dec 2026. Strength exists only as blog content and as an open feature request. Running has been a cross-training feature since Jan 2025, and wearable recovery and winter-sport guidance arrived in 2026.

### Cited Findings
- JOIN Running launched 10 Jan 2025 (byline). Running sessions are integrated into cycling plans and balanced for recovery and overall load. No load maths is published. — [JOIN: JOIN Running](https://join.cc/cycling-tips/join-cycling-app-launches-join-running-a-strategic-cross-training-feature-for-cyclists)
- A JOIN feature-request board has an item asking to schedule strength sessions, with a weekly count and RPE feeding the plan. — [JOIN Featurebase](https://joincycling.featurebase.app/en)
- Roadman (Aug 2026): JOIN is "not a full progressive strength programme". — [Roadman Cycling 2026](https://roadmancycling.com/best/best-cycling-training-apps)
- Strength appears only as blog content, for example "strength exercises for cyclists" (11 Sep 2026) and winter sports and cycling (6 Nov 2026). — [JOIN Strava club](https://www.strava.com/clubs/join-cycling)

### Gaps
- Whether non-cycling activities other than running count toward load is not documented.

## Head units and platform integrations

### Takeaway
JOIN has two-way or auto-export integrations with Garmin, Wahoo, Hammerhead Karoo (Mar 2026), Zwift and ROUVY (Sep 2026, two-way), and imports activities from Strava. Workouts can also be downloaded as .fit files. Outdoor structured workouts run through these head units. I found no 2026 JOIN source that confirms TrainingPeaks or Intervals.icu integration.

### Cited Findings
- Auto Export (25 May 2026) supports Garmin, Wahoo, Zwift and Hammerhead and can be switched on or off in Connected Accounts. — [JOIN: Auto Export](https://join.cc/cycling-tips/join-plans-it.-your-device-gets-it.-auto-export-is-live)
- Hammerhead (14 Mar 2026) syncs both ways: workouts go to the Karoo and rides come back into JOIN for analysis and plan updates. Garmin, Wahoo and Strava are listed under Connected Accounts. — [JOIN: Hammerhead integration](https://join.cc/cycling-tips/hammerhead-integration-in-join-train-on-your-karoo)
- ROUVY: "JOIN now syncs with ROUVY in both directions" (23 Sep 2026). — [JOIN Strava club](https://www.strava.com/clubs/join-cycling); [JOIN blog index](https://join.cc/cycling-tips)
- .fit export and Zwift connection. — [Google Play listing](https://play.google.com/store/apps/details?id=cc.join.cycling&hl=en)
- The App Store and older marketing say JOIN "works together with" Garmin, Wahoo, Strava, Zwift and TrainingPeaks. The TrainingPeaks claim is undated and may be old. — [App Store](https://apps.apple.com/us/app/id1167933055)
- Wearables: Oura (Aug 2026) and WHOOP (Oct 2026) are automatic. Garmin and Fitbit readiness are manual. — see the adaptation section above.
- Indoor: JOIN has its own indoor workout player and runs group JOIN classes and an "Indoor Series 2.0" on Zwift (Sep-Dec 2026). — [JOIN pricing](https://join.cc/pricing); [JOIN Strava club](https://www.strava.com/clubs/join-cycling)

### Gaps
- Intervals.icu: no evidence of integration. TrainingPeaks is unconfirmed as current. MyWhoosh: not found.

## Price, user base, reviews and weaknesses

### Takeaway
One tier costs €16.99 a month or €119.99 a year (€9.99 a month), with a 7-day trial. A promotional offer gives 25% off annual. The App Store rating is about 4.7 from about 1.9k reviews. JOIN does not publish a user count, but the community rode 191 million km in 2026. The main weaknesses for experienced riders are an opaque algorithm and Level, little manual control over the plan structure, no strength programme, and Garmin readiness limits.

### Cited Findings
- €16.99 a month or €119.99 a year (shown as €9.99 a month, "save 40%"). "No tiers". 7-day free trial (older marketing said 2 weeks). — [JOIN pricing](https://join.cc/pricing); [App Store](https://apps.apple.com/us/app/id1167933055)
- REBOUND 2026 campaign: 25% off a 12-month subscription. — [JOIN x REBOUND 2026](https://join.cc/campaigns/rebound26)
- App Store (BE) rating about 4.7 from about 1.9k reviews. The developer is JOIN Sports B.V. (Netherlands). The app launched Nov 2016. — [App Store BE](https://apps.apple.com/be/app/join-cycling-fitness-planner/id1167933055); [Crunchbase/Apptopia](https://www.crunchbase.com/apptopia_app/4b676e2d-1ade-4396-af22-d5fc792c4df6)
- "Loved by thousands", with no exact count. "Your Year in JOIN" (4 Dec 2026): the community rode 191 million km in 2026. — [join.cc](https://join.cc); [JOIN Strava club](https://www.strava.com/clubs/join-cycling)
- 2025-2026 partnerships: BEAT Cycling Club (Oct 2026), KNWU (the Dutch federation; "Back in the Saddle", Sep 2026), Lanterne Rouge and Zwift, and "JOIN the Program" talent search (May 2025). — [JOIN Strava club](https://www.strava.com/clubs/join-cycling); [JOIN blog index](https://join.cc/cycling-tips)
- Other 2025-26 product changes: Group Stats (May 2025), Zwift classes back (Sep 2025), Home screen upgrade (1 Apr 2026), Activity Sharing images (17 Nov 2026). — [JOIN blog index](https://join.cc/cycling-tips)
- Negative signals: JustUseApp's NLP aggregate puts negative experience at 66.7%, citing bugs and "light on cycling". This is a small, automated and low-reliability sample. — [JustUseApp](https://justuseapp.com/en/app/1167933055/join-cycling-coach-app/reviews)
- Experienced-rider critiques (2021-22, older): "a little too simplistic", no real metrics beyond Level, long-term planning a black box, short slots limit intensity, ERG/Garmin quirks. Praise: sensible progression with fewer high-IF sessions than a comparable TrainerRoad plan, and excellent flexibility. — [TrainerRoad forum](https://www.trainerroad.com/forum/t/join-cycling-app/62908.md?page=2)
- Bikeradar coverage is a paid advertising feature, not an independent review. — [Bikeradar ad feature](https://bikeradar.com/advertising-feature/join-a-cycling-app-for-real-life-riders)

### Inferences
- Many 2021-22 complaints (visibility, metrics, device sync) were addressed in 2026 by the Calendar, the Performance and Progress dashboards and Auto Export. Opacity and lack of user control over periodisation probably remain the key gaps for experienced riders.

### Gaps
- No independent 2025-26 hands-on review found (DC Rainmaker, Bikeradar editorial, Cycling Weekly). No Reddit sentiment gathered. Some forum pages returned 403. Current Google Play rating not captured.

# Xert, TrainingPeaks and Intervals.icu: adaptive planning as of December 2026

Research date: 9 December 2026. About 18 tool calls were made. Primary sources are used where they could be reached. Competitor comparison pages (adaptcycling.com, aitoolsbakery.com, Leo Training, Triathlify) are marked as such, because they have a stake in the comparison. Anything not confirmed by a 2026 source is labelled **[unverified / older info]**.

## 1. How plans and blocks are created

### Takeaway
- **Xert** is the only one of the three with a model-driven plan generator. Forecast AI builds a day-by-day plan to a goal, event or race from your Fitness Signature (TP/HIE/PP) and your availability. XATA then picks each day's workout.
- **TrainingPeaks** has no AI or adaptive plan generator for self-coached athletes as of late 2026. Plans are static, coach-written products from a marketplace, or are built by a human coach.
- **Intervals.icu** offers a calendar, a text workout builder, a plan library and an Annual Plan generator that sets phases and load targets. Daily intelligence comes mostly from third-party AI tools and, since late 2026, an official MCP connector to Claude, ChatGPT or Gemini.

### Cited Findings

**Xert**
- Forecast AI supports Goal, Event and Race plans. Inputs are a start date, a target date, Max Weekly Hours and, for Goals, Manual Signature Targets for Threshold Power (TP), High Intensity Energy (HIE) and Peak Power (PP) — [Xert blog: Plan Ahead](https://www.baronbiosys.com/xfai-plan-ahead/)
- Forecast AI projects the TP/HIE/PP the plan can reach. If the targets are out of reach, it says so and gives "the best plan it found". You can then adjust targets or hours and rerun it — [Xert blog](https://www.baronbiosys.com/xfai-plan-ahead/)
- **New on 7 October 2026:**
  - Future start dates for Forecast AI plans.
  - Before the start date, the athlete follows a XATA "Pre-Plan Maintenance" plan that holds current fitness. The plan is built "from your fitness today, not from a prediction of where you'll be on your start date" — [Xert Update October 2026 (forum)](https://forum.xertonline.com/t/xert-update-october-2026/49658); [Xert blog](https://www.baronbiosys.com/xfai-plan-ahead/)
- **Other features in the same October 2026 update:**
  - Activity Tags: Race, Event, Workout, Commute and custom tags.
  - My Seasons: compares Training Load and Fitness Signature across seasons, with upcoming Forecast AI projections shown against earlier years.
  - A rebuilt Activities dashboard with filters for Difficulty, XSS, Focus and Breakthroughs.
  - Progression charts with custom date ranges.
  - An option to "automatically scale recommended workout Difficulty with your Training Load".
  - Source: [Xert forum, Oct 2026](https://forum.xertonline.com/t/xert-update-october-2026/49658)
- **Where it lives:** plans are set up under My Fitness > Program > Change Program — [Xert blog](https://www.baronbiosys.com/xfai-plan-ahead/)
- **XATA (Adaptive Training Advisor)** ranks every workout each day. It weighs your training surplus or deficit, Training Status, program type, event date and a user-chosen Improvement Rate, which sets the weekly volume Xert asks for — [adaptcycling.com comparison, 25 Nov 2026 (competitor)](https://www.adaptcycling.com/guides/xert-vs-trainerroad)
- **Reported bug, January 2026:** users had trouble generating Forecast AI plans. One user traced it to many activities with locked signatures — [Xert forum thread](https://forum.xertonline.com/t/forecast-ai-training-plan-cannot-be-forecasted/48900)

**TrainingPeaks**
- **Plans:**
  - The plan marketplace sells coach-written plans for triathlon, cycling, running, swimming, rowing, winter sports and strength.
  - Plans are applied to your calendar by date and are bought separately from Premium.
  - Coaches can use "Dynamic Training Plans" to push dated workouts to many athletes.
  - The Annual Training Plan (ATP) is a Premium planning tool.
  - Source: [aitoolsbakery TrainingPeaks review, 22 Sep 2026 (competitor)](https://aitoolsbakery.com/blog/trainingpeaks-review/)
- **No AI coach:** "No AI coaching or workout generator was found on the pricing, feature or help pages." The only AI mentioned is "AI race bots" in TrainingPeaks Virtual — [aitoolsbakery, Sep 2026](https://aitoolsbakery.com/blog/trainingpeaks-review/)
- **Conflicting claim:** another 2026 comparison says TrainingPeaks has a coach-facing text-to-workout "Workout Generator". A third says that as of September 2026 TrainingPeaks offered "no adaptive plans, AI-generated workouts or automatic rescheduling" — [paincave / triathlify search summaries](https://triathlify.com/en/blog/triathlify-vs-trainingpeaks); [Leo Training comparison](https://leotraining.app/compare/trainingpeaks). I could not confirm a "Workout Generator" on TrainingPeaks' own pages.
- **The official "What's New" page lists no adaptive or AI features.** It does list:
  - Athlete Home dashboard
  - Analyze 360: interval and climb detection, lap comparison
  - Modeled Power: mFTP, FRC, Pmax, and an Anaerobic Battery (dFRC)
  - Workout Comparison
  - Fueling Insights
  - Health Insights
  - Strength Workout Builder (July 2024)
  - Source: [TrainingPeaks What's New](https://www.trainingpeaks.com/trainingpeaks-feature-updates/)
- **"Adaptive training" announcement, about 2020:** an old TrainerRoad forum thread discusses a TrainingPeaks announcement of an "adaptive platform and API" built to "scale coach personas". No consumer adaptive-plan product from it appears in 2026 sources **[older info; status unconfirmed]** — [TrainerRoad forum](https://www.trainerroad.com/forum/t/trainingpeaks-announcing-adaptative-training/22081?page=2)
- **Garmin acquisition:**
  - Garmin acquired TrainingPeaks and TrainHeroic. The deal closed 20 July 2026 per Garmin's 10-Q and was announced 22 July 2026.
  - About 120 employees joined Garmin, and terms were not disclosed.
  - Sources: [Garmin 10-Q](https://www.sec.gov/Archives/edgar/data/0001121788/000119312526322114/grmn-20260627.htm); [Barchart / press release](https://www.barchart.com/story/news/3400266/garmin-acquires-trainingpeaks-and-trainheroic-leading-endurance-and-strength-training-platforms-for-athletes-and-coaches)
- **Other 2026 releases:**
  - Messaging between coaches and Premium athletes (February 2026).
  - GPXplore route riding in TrainingPeaks Virtual (February 2026) — [DC Rainmaker](https://www.dcrainmaker.com/2026/02/trainingpeaks-virtual-massively-gpxplore.html/comment-page-1)
  - Performance Insights for Premium athletes (September 2026). These describe form and recovery but do not prescribe workouts — [aitoolsbakery](https://aitoolsbakery.com/blog/trainingpeaks-review/)
  - A Strava integration (March 2026) and a TP Virtual "Racing and Exploring" update (23 November 2026). These were seen in search summaries only, and the help-centre release notes returned HTTP 403 — [TP Virtual release notes](https://help.trainingpeaks.com/hc/en-us/articles/34924247758477-TrainingPeaks-Virtual-Release-Notes)

**Intervals.icu**
- **Planning tools:**
  - Drag-and-drop calendar with a workout library, weekly totals and third-party calendar import.
  - Text-based Workout Builder that targets power, HR, pace or cadence, and imports and exports ZWO, FIT, MRC and ERG files.
  - Training Plans built by drag-and-drop and applied to calendars, in bulk for coaches.
  - Source: [intervals.icu Plan features](https://www.intervals.icu/features/plan/)
- **Annual Plan:** "You choose a target race, and the generator works backward to set Base, Build, and Peak phases. You can set weekly hours, progression rates, recovery weeks, and taper length" — [intervals.icu Plan features](https://www.intervals.icu/features/plan/)
- **Plan library:** you find plans through Library > Search plans. A plan starts on the day it is dropped. There is no "apply by end date" option and no list of applied plans (open feature request, 2026) — [forum: Training plans now supported](https://forum.intervals.icu/t/training-plans-now-supported/1599); [forum feature request](https://forum.intervals.icu/t/maintain-a-link-between-applied-plans-and-the-calendar/130791)
- **Third-party plans:** TrainingPeaks plans can be copied to Intervals with the open-source tp2intervals tool — [GitHub tp2intervals](https://github.com/freekode/tp2intervals)
- **AI, December 2026:** the official MCP server connects Claude, ChatGPT or Gemini to an athlete's or coach's data. It reads activities, wellness, planned workouts and zones, and can put workouts on the calendar. It started as a beta — [Intervals.icu News 2026-12-08](https://forum.intervals.icu/t/intervals-icu-news-2026-12-08/134119); [MCP beta thread](https://forum.intervals.icu/t/intervals-mcp-connector-official-mcp-beta-testers-needed/133365)
- **Third-party AI coaches** run on the Intervals API: Coach Watts, ICU Coach, AI Coach Cloud (Claude-based, posts workouts) and athletedata, among others — [Intervals forum, AI Tools category](https://forum.intervals.icu/t/ai-coach-cloud-claude-intervals-icu-agentic-workout-posting-and-manipulation-looking-for-founding-members-to-join-use-and-give-feedback/129804)

### Inferences
- For a "goal block around fixed weekly availability", Xert Forecast AI is the closest analogue to a fully automatic planner. Intervals' Annual Plan is a load and phase planner: it sets targets rather than choosing sessions. TrainingPeaks relies on a human or a static plan.
- The Garmin ownership of TrainingPeaks may lead to adaptive features through Garmin Coach or Training Readiness in future. Nothing to that effect has been announced.

### Gaps
- I could not confirm whether the Intervals Annual Plan picks specific workouts or only sets weekly load and hours targets. Its page wording suggests targets only.
- I could not confirm the TrainingPeaks "Workout Generator" from official sources.

## 2. Daily adaptation: inputs, how sessions change, missed workouts

### Takeaway
- **Xert:** XATA re-ranks workouts every day from power-derived Training Load, Training Status (freshness) and surplus or deficit. Missed or substituted rides are absorbed automatically. Forecast AI itself needs a manual "Adapt Forecast" press to rebuild.
- **TrainingPeaks:** no automatic adaptation. Compliance colouring shows how closely a workout was followed, and changes are made by the athlete or coach. One exception: since September 2026, TP Virtual can select a workout of the day from Garmin Training Readiness.
- **Intervals.icu:** no native automatic adaptation. It shows load, form and wellness data, and adaptation comes from the user or third-party AI tools.

### Cited Findings
- **Xert:** "miss a workout or do something different, and XATA adjusts automatically." A hard group ride moves Training Status toward Tired, so the next recommendation becomes easier. The scale runs from Very Fresh to Very Tired. Forecast updates require pressing Adapt Forecast — [adaptcycling.com (competitor), Nov 2026](https://www.adaptcycling.com/guides/xert-vs-trainerroad)
- **Xert:** XATA "weighs your availability alongside your current XSS deficit or surplus" — [Xert glossary: Training Availability](https://www.baronbiosys.com/glossary/training-availability/)
- **Xert:** since October 2026 there is an option to auto-scale recommended workout Difficulty with Training Load — [Xert forum Oct 2026](https://forum.xertonline.com/t/xert-update-october-2026/49658)
- **Xert:** the main inputs are power data, Fitness Signature (with breakthrough detection, so no formal test is needed) and Training Load. I found no evidence that HRV or sleep feeds XATA — [adaptcycling.com](https://www.adaptcycling.com/guides/xert-vs-trainerroad)
- **TrainingPeaks:**
  - "Plans don't adjust automatically."
  - Performance Insights (September 2026) are descriptive.
  - TP Virtual v0.4.39 (21 Sep 2026) "can select a workout of the day based on Garmin Training Readiness".
  - Source: [aitoolsbakery (competitor), Sep 2026](https://aitoolsbakery.com/blog/trainingpeaks-review/). Not verified against the release notes, which returned 403.
- **TrainingPeaks:** compliance colour bars show how closely a planned workout was followed — [TP What's New](https://www.trainingpeaks.com/trainingpeaks-feature-updates/)
- **Intervals.icu:** a third-party AI tool, AI Coach Cloud, gives daily briefings from fitness and fatigue trends and lap data — [Intervals forum](https://forum.intervals.icu/t/ai-coach-cloud-claude-intervals-icu-agentic-workout-posting-and-manipulation-looking-for-founding-members-to-join-use-and-give-feedback/129804)

### Inferences
- Xert adapts on load and power only, and is blind to wellness. TrainingPeaks and Intervals collect wellness data but do not prescribe from it natively. This leaves room for a planner that combines readiness or HRV with load-based adaptation.

### Gaps
- I found no source on how Xert handles a missed key workout within Forecast AI, for example whether it pushes the workout or drops it, beyond XATA's automatic re-ranking.

## 3. Availability handling

### Takeaway
Only Xert models per-day availability explicitly and fits the plan to it. Intervals' Annual Plan takes weekly hours. TrainingPeaks has no availability model.

### Cited Findings
- **Xert, per-day availability:**
  - Weekly defaults are set under Profile > General > Weekly Availability, and single days are overridden in the Fitness Planner (Clock icon).
  - For each day you set available or not, the time of day and the duration. "Use Advisor" uses your typical duration for that day.
  - "Apply Weekly" makes a day's setting the default for matching days.
  - Source: [Xert glossary](https://www.baronbiosys.com/glossary/training-availability/)
- **Xert, Fixed vs Flexible availability:** Fixed keeps duration constant across the plan. Flexible lets Forecast AI add time as training demands rise. Forecast AI rebuilds after you click Adapt Forecast. "Marking too many days unavailable may prevent Forecast AI from meeting your goals". Higher intensity can reduce the time needed to reach the XSS target, so plans do not necessarily fill the full time slot — [Xert glossary](https://www.baronbiosys.com/glossary/training-availability/)
- **Xert, Max Weekly Hours:** an input to Forecast AI that should reflect the time you can realistically commit — [Xert blog](https://www.baronbiosys.com/xfai-plan-ahead/)
- **Intervals.icu:** the Annual Plan takes weekly hours. Calendar workouts are moved by drag-and-drop, and there is no automatic rescheduling — [intervals.icu Plan](https://www.intervals.icu/features/plan/)
- **TrainingPeaks:** no automatic rescheduling (September 2026) — [Leo Training (competitor)](https://leotraining.app/compare/trainingpeaks)

### Inferences
- Xert's Fixed/Flexible model and per-day time-of-day setting are the benchmark feature to compare against on availability.

### Gaps
- I found no Intervals or TrainingPeaks per-day availability settings documented in 2026.

## 4. Goal and event specificity, periodisation, recovery cadence, tapering

### Takeaway
- **Xert** targets a physiological profile (TP/HIE/PP) and an event date, with program type and "focus" (signature workouts by energy system). It does not use named event templates such as TT or crit.
- **Intervals.icu:** the Annual Plan gives Base, Build and Peak phases, recovery weeks and taper length.
- **TrainingPeaks:** specificity depends on which coach plan is bought or what the coach builds. The ATP sets periods and TSS by week.

### Cited Findings
- **Xert:** goals use manual TP/HIE/PP targets. Plan types are Goal, Event and Race — [Xert blog](https://www.baronbiosys.com/xfai-plan-ahead/). XATA uses program type and event date — [adaptcycling](https://www.adaptcycling.com/guides/xert-vs-trainerroad). Workouts and activities carry a "Focus", filterable since October 2026 — [Xert forum](https://forum.xertonline.com/t/xert-update-october-2026/49658)
- **Xert:** Activity Tags mark Race and Event activities on season charts (October 2026) — [Xert forum](https://forum.xertonline.com/t/xert-update-october-2026/49658)
- **Intervals.icu:** the Annual Plan generator "works backward" from the target race. It has configurable progression rates, recovery weeks and taper length — [intervals.icu Plan](https://www.intervals.icu/features/plan/)
- **TrainingPeaks:** the ATP is a Premium feature, and marketplace plans cover many sports — [aitoolsbakery](https://aitoolsbakery.com/blog/trainingpeaks-review/)

### Inferences
- Xert's TP/HIE/PP targeting maps roughly to rider types: a TT rider needs high TP, a crit rider needs HIE and PP. The user has to translate an event into those targets.

### Gaps
- I could not confirm Xert's recovery-week cadence or taper logic from a 2026 source. Older documentation describes the Training Status and "Improvement Rate" logic **[unverified]**.
- I did not confirm the current controls of the TrainingPeaks ATP (event priority A/B/C, period templates). These are long-standing features **[older info]**.

## 5. Outdoor workouts on head units

### Takeaway
All three push structured workouts to devices to some degree, and all ingest outdoor rides into load. I did not get 2026 primary detail on Garmin or Wahoo sync for Xert or Intervals.

### Cited Findings
- **Xert:** outdoor rides feed the Fitness Signature and Training Status like any other ride — [adaptcycling](https://www.adaptcycling.com/guides/xert-vs-trainerroad)
- **TrainingPeaks:**
  - Workouts sync to Apple Watch (December 2023) and FORM goggles. HRV and health metrics sync from Garmin (June 2023).
  - The What's New page does not explicitly list Garmin or Wahoo structured-workout sync — [TP What's New](https://www.trainingpeaks.com/trainingpeaks-feature-updates/)
  - TrainingPeaks lists Wahoo, Polar, COROS and Suunto among supported devices — [aitoolsbakery](https://aitoolsbakery.com/blog/trainingpeaks-review/)
  - TrainingPeaks has long synced planned workouts to Garmin Connect and Wahoo **[older info, unverified for 2026]**.
- **Intervals.icu:**
  - The Workout Builder "syncs to devices" — [intervals.icu Plan](https://www.intervals.icu/features/plan/)
  - Workout targets stay aligned after a recording pause (December 2026) — [Intervals news 2026-12-08](https://forum.intervals.icu/t/intervals-icu-news-2026-12-08/134119)
  - Magene / OnelapFit integration added (December 2026) — [Intervals news 2026-12-08](https://forum.intervals.icu/t/intervals-icu-news-2026-12-08/134119)

### Inferences
- After the Garmin acquisition, TrainingPeaks support for Wahoo and other rival devices is an open question. No change has been announced.

### Gaps
- Xert's Garmin Connect IQ app and Wahoo workout push, and how they handle outdoor execution (MPA-based targets on the head unit), are not confirmed for 2026. Long-standing features per older knowledge **[unverified]**.
- Intervals' Garmin and Wahoo calendar sync details for 2026 are not confirmed.

## 6. Readiness, wellness and HRV data handling

### Takeaway
- **Intervals.icu** has the richest wellness data store (RHR, HRV rMSSD and SDNN, sleep, readiness, subjective scores, synced from Garmin, Oura, Polar and others). It does not compute readiness itself.
- **TrainingPeaks** syncs HRV, RHR, sleep and Oura scores into Health Insights.
- **Xert** uses power-based freshness (Training Status), not HRV.

### Cited Findings
- **Intervals.icu, fields:** RHR, HRV (RMSSD), HRV (SDNN), Sleep Score, Avg Sleeping HR, Readiness and more, selectable via "Fields" in the wellness dialog. It auto-syncs from Garmin, Polar, Oura, Amazfit, Huawei and others — [intervals.icu Wellness](https://www.intervals.icu/features/wellness/); [forum HRV fields](https://forum.intervals.icu/t/hrv-wellness-fields/2754)
- **Intervals.icu, readiness:** Intervals does not compute readiness; the value comes from another app. Users report Garmin Training Readiness is not an import option — [forum: How is readiness calculated](https://forum.intervals.icu/t/how-is-readiness-calculated/8491); [forum: Garmin training readiness](https://forum.intervals.icu/t/garmin-training-readiness/14534)
- **Intervals.icu, December 2026:** Oura now adds SpO2 and VO2max. The Android app has Health Connect, and the iOS app was in review — [Intervals news 2026-12-08](https://forum.intervals.icu/t/intervals-icu-news-2026-12-08/134119)
- **TrainingPeaks:** Garmin HRV and daily health metrics (June 2023), resting HR (October 2023), and Oura sleep, HRV and stress into Health Insights. Garmin Women's Health cycle data — [TP What's New](https://www.trainingpeaks.com/trainingpeaks-feature-updates/)
- **TrainingPeaks, PMC:** Fitness (CTL), Fatigue (ATL) and Form (TSB). Form bands run from "Recharging" to "Overloading", and a ramp of 9 or more CTL a week is labelled "Going Hard" — [aitoolsbakery](https://aitoolsbakery.com/blog/trainingpeaks-review/)
- **Xert:** Training Status runs from Very Fresh to Very Tired — [adaptcycling](https://www.adaptcycling.com/guides/xert-vs-trainerroad)

### Inferences
- None of the three natively turns HRV or sleep into a session change. Intervals plus an AI tool, or TP Virtual's Garmin Readiness workout of the day, come closest.

### Gaps
- I found no 2026 evidence that Xert ingests HRV or sleep.

## 7. Evidence base and transparency of models

### Takeaway
- **Xert:** a proprietary three-parameter critical-power-style model (MPA, Fitness Signature), described publicly. I found no peer-reviewed validation in this search.
- **TrainingPeaks and Intervals.icu:** the published Banister / Coggan impulse-response model (TSS, CTL, ATL, TSB), which is transparent but simple.

### Cited Findings
- **Xert:** the Fitness Signature (TP, HIE, PP) is fitted from power data. Maximal Power Available (MPA) is computed second by second, and the page calls it a "three-parameter cousin of the critical-power model". Breakthrough detection updates fitness without tests — [adaptcycling](https://www.adaptcycling.com/guides/xert-vs-trainerroad)
- **Xert:** My Seasons predictions are based on training load relative to each season's best breakthrough, so they "can differ slightly from Forecast AI's end-of-plan estimate" — [Xert blog](https://www.baronbiosys.com/xfai-plan-ahead/)
- **TrainingPeaks:** TSS, CTL/ATL/TSB and Modeled Power (mFTP, FRC, Pmax, dFRC) — [TP What's New](https://www.trainingpeaks.com/trainingpeaks-feature-updates/). Metrics "are only as accurate as your threshold settings" — [aitoolsbakery](https://aitoolsbakery.com/blog/trainingpeaks-review/)
- **Intervals.icu:** the fitness chart is "the classic Performance Management Chart". Custom formulas can reference other plots (December 2026) — [Intervals news 2026-12-08](https://forum.intervals.icu/t/intervals-icu-news-2026-12-08/134119)

### Inferences
- Xert's forecasts (projected TP at target date) are the most ambitious claims of the three and the least independently validated.

### Gaps
- I did not search for academic validation of Xert MPA or Forecast AI accuracy.

## 8. Price, integrations, weaknesses and reviews

### Takeaway
- **Xert:** about $14.99/month or $99.95/year, one tier.
- **TrainingPeaks Premium:** $19.95/month or $134.99/year, with plans bought separately.
- **Intervals.icu:** free, with optional supporter payment **[amount unverified for 2026]**.

### Cited Findings

**Xert**
- $14.99/month or $99.95/year, with a 30-day trial and no card required. After the trial, a free account loses workouts, plans, Fitness Signature and apps — [adaptcycling (checked 25 Nov 2026)](https://www.adaptcycling.com/guides/xert-vs-trainerroad)
- Weaknesses named on the same page:
  - Needs power data.
  - The rider must read XSS, focus and Training Status and decide.
  - Forecast needs manual Adapt Forecast presses.
  - Indoor experience is less polished than TrainerRoad.
  - Source: [adaptcycling (competitor)](https://www.adaptcycling.com/guides/xert-vs-trainerroad)
- User feedback on the October 2026 update: progression-chart XSS scale issues and settings not remembered across sessions — [Xert forum](https://forum.xertonline.com/t/xert-update-october-2026/49658)

**TrainingPeaks**
- Premium: $19.95/month, $49/quarter or $134.99/year. The annual price rose from $124.99 on 2 April 2025. Premium has a 14-day trial. Coach Edition starts at $21.99/month — [aitoolsbakery, Sep 2026](https://aitoolsbakery.com/blog/trainingpeaks-review/)
- Weaknesses:
  - No AI coaching.
  - Restrictive refunds.
  - Auto-renew cannot be turned off in the mobile app.
  - Virtual still on 0.x releases.
  - Device support uncertain under Garmin.
  - Source: [aitoolsbakery](https://aitoolsbakery.com/blog/trainingpeaks-review/)
- TP Virtual has become part of Premium (2026) — [DC Rainmaker, Feb 2026](https://www.dcrainmaker.com/2026/02/trainingpeaks-virtual-massively-gpxplore.html/comment-page-1)

**Intervals.icu**
- Forum users report the MCP connector works with Claude, with ChatGPT on Plus (Pro not required) and with Gemini — [Intervals news 2026-12-08](https://forum.intervals.icu/t/intervals-icu-news-2026-12-08/134119)
- Weaknesses:
  - No end-date plan application.
  - No tracking of applied plans.
  - Source: [forum request](https://forum.intervals.icu/t/maintain-a-link-between-applied-plans-and-the-calendar/130791)

### Inferences
- On price and features, Intervals.icu plus an external AI is the low-cost DIY option. Xert is the low-cost automatic option. TrainingPeaks is the coach ecosystem.

### Gaps
- I did not fetch independent 2026 reviews (DC Rainmaker or BikeRadar) of Xert Forecast AI or Intervals planning; competitor pages were the main secondary sources.
- The Intervals.icu supporter price for 2026 is unconfirmed. Historically it was about $4/month **[older info]**.

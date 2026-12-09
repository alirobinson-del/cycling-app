# Wahoo SYSTM, Garmin, Zwift and AI-coach apps: how they plan and adapt training (state as of Dec 2026)

Research date: 9 Dec 2026. Many vendor support pages (Wahoo help centre, BikeRumor) returned HTTP 403 to the fetcher, so some points rest on search snippets, third-party guides and forum threads. Each point says where it came from. Several comparison pages (LeCoach, AdaptCycling, Project Summit, CyclingCoachAI, Transition) are run by competing apps, so treat what they say about rivals with caution.

## Plan creation: goals, periodisation, recovery, taper, athlete-type assessment

### Takeaway
Wahoo SYSTM builds a fixed, periodised plan from Plan Builder inputs (discipline or event, training load, time available) and sets targets from its 4DP (four-dimensional power) profile. Garmin Cycling Coach builds an adaptive plan towards a dated event. Its prebuilt plans cover 100 mi or 100 km, short race, time trial and MTB. Zwift plans are mostly fixed templates scaled to FTP. The AI coaches (Humango, Athletica, JOIN and others) generate plans from goals and availability. None of the sources documents a climbing-specific or crit-specific periodisation logic of the kind our planner uses.

### Cited Findings
**Wahoo SYSTM**
- Plan Builder takes event type, training load and time available, and the plan is shaped by the rider's 4DP results. Disciplines are road, triathlon/multisport, cyclocross, gravel, MTB and eSports. — [CyclistsHub SYSTM review 2026](https://www.cyclistshub.com/wahoo-systm-review/)
- 4DP is a profile with four numbers, closer to Critical Power than a single FTP. It is built from personal information at sign-up and updated with the Full Frontal or Half Monty test. BikeRumor's companion guide (Oct 2023, older) says plans "balance hard and easy sessions to allow recovery" and target a rider's strengths and weaknesses. — [BikeRadar SYSTM guide (Oct 2023)](https://www.bikeradar.com/advice/buyers-guides/wahoo-systm-guide)
- SYSTM assigns a Rider Type (e.g. Attacker, Pursuiter, Sprinter, Time Trialist, Climber/Rouleur), builds a complete 4DP power profile and tailors workout power targets to it. — [Wahoo blog "What is SYSTM"](https://www.wahoofitness.com/blog/what-is-systm/) (via search snippet)
- March 2025 (user report): an app update changed the 4DP classification algorithm, and the Wahoo app relabelled 4DP/Full Frontal as "Fitness Assessment". — [Wahoo forum "New 4DP"](https://wahoox.forum.wahoofitness.com/t/new-4dp/28610)
- Sources conflict on adaptivity. A 2026 comparison says SYSTM plans are periodised and fixed: when you miss a workout, Wahoo's own advice is to move sessions and resume. A Feb 2026 review says the experience "feels closer to TrainerRoad-style adaptive guidance". — [CyclingCoachAI TrainerRoad vs SYSTM](https://cyclingcoachai.com/trainerroad-vs-wahoo-systm/); [CyclistsHub](https://www.cyclistshub.com/wahoo-systm-review/)

**Garmin**
- Garmin Cycling Coach is free in Garmin Connect and built around a dated goal. Its prebuilt plans target a distance (100 mi / 100 km) or a ride type (short race, time trial, mountain biking). It adapts using training status, training load and load focus, VO2 max, recovery time and recently completed workouts. Garmin's example swaps a hard session for a recovery ride after poor sleep logged on a watch. — [AdaptCycling Garmin Edge plans guide (updated 25 Nov 2026)](https://www.adaptcycling.com/guides/garmin-edge-training-plan)
- Daily Suggested Workouts (DSW) on Edge recommend one workout a day based on previous activities in Garmin Connect. They need one week of riding with heart rate and power first, and a VO2 max estimate before they can aim at a race. They adapt to a race added to the calendar, and the event glance counts down to events within 365 days. — [Edge 1050 manual](https://www8.garmin.com/manuals/webhelp/GUID-08ACA9FC-DEE6-4C8D-8A95-F62181C512E9/EN-US/Edge_1050_OM_EN-US.pdf); [Edge 540 manual](https://www8.garmin.com/manuals/webhelp/GUID-17DE938E-466A-4746-BDBF-7A6FC1B3A32C/EN-US/Edge_540_OM_EN-US.pdf); [AdaptCycling](https://www.adaptcycling.com/guides/garmin-edge-training-plan)
- A scheduled Coach or training-plan workout takes precedence over the DSW prompt (Garmin, as summarised by a third party). — [iTechGuides Garmin Coach vs DSW](https://www.itechguides.com/garmin-coach-vs-daily-suggested-workouts-the-differences-explained/)

**Zwift**
- A competitor page describes Zwift plans as fixed templates scaled to FTP. This predates or ignores the Sept 2026 WHOOP update. — [LeCoach vs Zwift](https://lecoach.app/vs/zwift) (via search snippet)

**AI coaches**
- Humango builds plans around available time and training days and adapts to availability, performance, travel and wearable data across swim, bike, run and strength. Its AI coach is called "Hugo". — [FueledByLOLZ Humango review (Aug 2024, older)](https://fueledbylolz.com/2024/08/28/humango-review/); [Transition comparison](https://www.transition.fun/blog/transition-vs-tridot-athletica-humango-ai-endurance-trainingpeaks); [CyclingCoachAI roundup](https://cyclingcoachai.com/best-cycling-training-apps/)
- TrainerDay's Coach Jack asks onboarding questions and builds a custom plan. It is "very customizable: weekly hours, daily hours, which days, intensity" and can export to TrainingPeaks or Garmin Connect. It builds the plan once, and then you edit it; it does not auto-adjust like TrainerRoad. — [TrainerDay forum Coach Jack](https://forums.trainerday.com/t/coach-jack-beta-custom-plan-creator/851); [AdaptCycling TrainerRoad vs TrainerDay](https://www.adaptcycling.com/guides/trainerroad-vs-trainerday)
- Enduco builds a custom plan from goals, current fitness and "the body's needs", with an AI Coach Chat for guidance and plan adjustments. — [Enduco App Store listing](https://apps.apple.com/app/id1483216578)
- Lean Race Plan (launched 30 Nov 2026) builds a race-based plan with watt targets from FTP. It can be managed through ChatGPT, Claude or its own AI coach. — [NowFound launch listing](https://nowfound.app/launch/lean-race-plan-cycling-training-plans-you-can-manage-through)

### Inferences
- Wahoo has the only real athlete-type assessment (4DP plus Rider Type), but it mainly scales targets rather than changing plan structure by goal. Garmin's "time trial" and "short race" plans come closest to goal-specific blocks. None documents an explicit climbing or crit block structure, taper length rules or a recovery-week cadence, so our goal profiles and cadence controller look differentiated on paper.

### Gaps
- Could not read Wahoo's Training Plan FAQ (403), so recovery-week cadence (e.g. 3:1), taper length and whether Rider Type changes plan content are unconfirmed.
- No official source on Garmin Cycling Coach's recovery or taper structure, or its launch date.
- **Sistema**: no search results found for an AI cycling coach of this name. It may be misnamed or too small to be indexed.

## Daily adaptation inputs (power, RPE, HRV, sleep, readiness) and what changes when readiness is low

### Takeaway
Garmin and (since Sept 2026) Zwift are the only big platforms that feed recovery data into daily suggestions. Garmin does this only when the rider also wears a Garmin watch. Zwift only acts on WHOOP "red" days. Wahoo SYSTM has no documented HRV or sleep input. Among the AI coaches, JOIN, Humango, IntervalCoach and AI Endurance act on HRV or readiness automatically. Athletica says explicitly that its AI coach advises but does not change training on its own.

### Cited Findings
- **Garmin:** Training Readiness runs from poor to prime and draws on sleep, HRV, recovery time and stress (Garmin also lists acute training load, HRV status, sleep history and stress history). It is a watch metric, and the Edge 1050 manual doesn't list it, so a rider who uses only an Edge won't see it. — [AthleteData Garmin coach vs AI coach 2026](https://www.athletedata.health/guides/garmin-coach-vs-ai-coach); [Garmin blog HRV & Training Readiness](https://www.garmin.com/en-MY/blog/fitness/new-features-on-garmin-smartwatches-help-to-maximize-your-training/)
- **Garmin:** The Edge DSW documentation lists no HRV, sleep or Training Readiness input and does not cover low-readiness behaviour. Cycling Coach's documented example is poor sleep leading to a recovery ride instead of a hard session. — [AdaptCycling](https://www.adaptcycling.com/guides/garmin-edge-training-plan)
- **Garmin Connect+** (launched March 2025, $6.99/month or $69.99/year, 30-day trial) adds "Active Intelligence": AI-generated daily insights from health and activity data. For Run/Cycling Coach users it adds coach videos and educational content. The Coach plans themselves stay free. — [DC Rainmaker Connect+ hands-on (Mar 2025)](https://www.dcrainmaker.com/2025/03/garmin-connect-plus-subscription-walkthrough.html); [AthleteData](https://www.athletedata.health/guides/garmin-coach-vs-ai-coach)
- Active Intelligence reception: reportedly still in beta. DC Rainmaker reportedly said he would not keep the subscription and called it mostly a summary of existing data; that is confirmed only via a secondary wiki. TechRadar reportedly called the insights "hilariously bad". — [Garmin Rumors wiki](https://wiki.garminrumors.com/Active_Intelligence); [AthleteData](https://www.athletedata.health/guides/garmin-coach-vs-ai-coach)
- Edge manuals list Connect+ "AI insights about your data and activities". The Edge 1050 manual also mentions AI insights covering nutrition. — [Edge 540 manual](https://www8.garmin.com/manuals/webhelp/GUID-17DE938E-466A-4746-BDBF-7A6FC1B3A32C/EN-US/Edge_540_OM_EN-US.pdf); [Edge 1050 manual](https://www8.garmin.com/manuals/webhelp/GUID-08ACA9FC-DEE6-4C8D-8A95-F62181C512E9/EN-US/Edge_1050_OM_EN-US.pdf)
- Garmin also has a separate "AI Coach" Connect IQ watch app (third-party, not Garmin's own feature). It gives morning, midday and evening recommendations on the watch. — [Connect IQ AI Coach](https://apps.garmin.com/en-US/apps/a083e371-7c25-48da-80a1-9d076cc1bf07)
- **Zwift (Fall 2026 update, live 9 Sept 2026):** the WHOOP Recovery Score is shown in Zwift Companion. On red days Zwift "will automatically adjust your Personal Recommendations", and sleep and recovery data will shape training recommendations. Zwift has not said how sessions change. A reverse sync of Zwift workouts into WHOOP was promised for "later this fall". — [Forbes 9 Sept 2026](https://www.forbes.com/sites/andrewwilliams/2026/09/09/zwift-update-brings-whoop-support-and-watopia-world-expansion/); [Gear and Grit](https://gearandgrit.com/zwift-fall-2026-update-whoop-watt-lock/); [BikeRumor](https://bikerumor.com/zwift-fall-2026-update-whoop-recovery-watt-lock-new-watopia-roads-zwift-ride-v2/) (search snippet; page 403)
- LeCoach's table says Zwift uses recovery data only on "Zwift Plus" with WHOOP (€29.99/month). The search found no other source for a "Zwift Plus" tier. — [LeCoach best AI cycling coach](https://lecoach.app/best-ai-cycling-coach)
- **Wahoo SYSTM:** recovery data is not mentioned in its feature set, and it has no chat coach. — [LeCoach](https://lecoach.app/best-ai-cycling-coach). Wahoo does have a "Daily Recommended Workouts for Wahoo app / SYSTM" help article; its inputs could not be read (403). — [Wahoo support](https://support.wahoofitness.com/hc/en-us/articles/22483546617618)
- **JOIN:** adapts to workouts, RPE, daily Readiness (a soreness and recovery rating the user can correct) and availability. Oura scores feed Readiness since August 2026, and WHOOP per its listing. — [Project Summit adaptive apps compare](https://projectsummit.app/compare/adaptive-cycling-training-apps)
- **TrainerRoad** (for reference): adapts to performance, a post-workout survey and accumulated stress. It has no HRV or recovery-data adaptation. — [Project Summit](https://projectsummit.app/compare/adaptive-cycling-training-apps); [LeCoach](https://lecoach.app/best-ai-cycling-coach)
- **Athletica:** uses power, recovery and fatigue, and can use HRV, resting HR and sleep. Its FAQ says the AI Coach "does not change your training on its own". Its cycling page claims the AI interprets HRV to adjust load, while a technical post says it advises rather than changes load; the sources conflict. — [Project Summit](https://projectsummit.app/compare/adaptive-cycling-training-apps); [Transition comparison](https://www.transition.fun/blog/transition-vs-tridot-athletica-humango-ai-endurance-trainingpeaks)
- **Humango:** imports HRV, resting HR and sleep automatically and adapts to subjective feedback. Hugo replans after the user confirms. — [Transition](https://www.transition.fun/blog/transition-vs-tridot-athletica-humango-ai-endurance-trainingpeaks); [LeCoach](https://lecoach.app/best-ai-cycling-coach)
- **Xert:** adapts to power and training status through a three-number Fitness Signature taken from every ride, with no separate test. HRV is not automatic. — [Project Summit](https://projectsummit.app/compare/adaptive-cycling-training-apps)
- **AI Endurance** reads HRV, resting HR and DFA a1 to decide when to push or back off. **IntervalCoach** (2026, built on Intervals.icu) reads HRV, sleep, sleep debt, training load and subjective wellness each morning and adjusts the day's session. — [AI Endurance](https://aiendurance.com/en); [the5krunner IntervalCoach (23 Jun 2026)](https://the5krunner.com/2026/06/23/intervalcoach-ai-training-app/)
- **Enduco**: no source found confirming HRV use. — [Enduco App Store](https://apps.apple.com/app/id1483216578)

### Inferences
- A rider with only an Edge and a power meter (no watch) gets no HRV or readiness adaptation from Garmin. Readiness-driven change is still rare and usually binary (red day = easier), with the exact rules undisclosed. Our readiness handling only needs to be explicit and transparent to beat most of these.

### Gaps
- Exact Garmin DSW behaviour at low readiness on watches (e.g. a "recovery" or "rest" suggestion) was not confirmed from a primary page in this pass.
- Wahoo's Daily Recommended Workouts inputs are unconfirmed.

## Availability: per-day time, filling available time, rescheduling, outdoor rides

### Takeaway
Wahoo SYSTM takes total available time but, per its forum, does not let users fix which weekdays to train or reschedule automatically. Missed weeks are handled by moving sessions or deleting and re-creating the plan. TrainerDay's Coach Jack takes per-day hours and chosen days but does not re-adapt. JOIN and Humango treat availability as a live input. Garmin plans sync to the Edge calendar, and AdaptCycling says Cycling Coach is not described as re-solving a week after a missed ride.

### Cited Findings
- SYSTM forum: users move single sessions in the calendar. To shift a plan, a moderator advised deleting it (only future rides are deleted) and re-creating it with a later end date. Users have asked for training-day selection and automatic rescheduling as feature requests; a reply said selecting days was not possible "at the moment" (older thread). — [Wahoo forum: move plan forward](https://wahoox.forum.wahoofitness.com/t/how-do-i-move-training-plan-a-few-days-forward/14731); [Ability to select training days](https://wahoox.forum.wahoofitness.com/t/ability-to-select-training-days/24152); [Adaptive training plans / block non-training days](https://wahoox.forum.wahoofitness.com/t/adaptive-training-plans-block-non-training-days/26423)
- SYSTM's Plan Builder uses available time. — [LeCoach](https://lecoach.app/best-ai-cycling-coach); [CyclistsHub](https://www.cyclistshub.com/wahoo-systm-review/)
- A 2026 PEZ feature calls SYSTM plans "logical, easy to follow and also easy to adjust". — [PezCycling News](https://pezcyclingnews.com/features/structured-cycling-training-with-wahoo-systm-and-the-kickr-core-2/) (via search snippet)
- Garmin: plans are set up in Connect and appear in the Edge training calendar. AdaptCycling (a competitor) says Cycling Coach is not described as re-solving a week after a missed ride. — [AdaptCycling](https://www.adaptcycling.com/guides/garmin-edge-training-plan)
- TrainerDay Coach Jack: weekly hours, daily hours and chosen days are set up front, and the plan is then edited manually. — [TrainerDay forum](https://forums.trainerday.com/t/coach-jack-beta-custom-plan-creator/851); [AdaptCycling](https://www.adaptcycling.com/guides/trainerroad-vs-trainerday)
- JOIN, Humango and CyclingCoach AI all handle availability. — [LeCoach](https://lecoach.app/best-ai-cycling-coach); [Project Summit](https://projectsummit.app/compare/adaptive-cycling-training-apps)
- Weakness of self-adjusting apps (a competitor's view): JOIN, Athletica and Humango "can guess wrong about why you missed a session". — [LeCoach](https://lecoach.app/best-ai-cycling-coach)

### Inferences
- Fixed weekly availability with per-day time slots (our slot-aware placement) is well supported only by JOIN, Humango and Coach Jack (setup only). SYSTM and Garmin are weak here.

### Gaps
- Whether Wahoo added training-day selection or auto-rescheduling in 2025-2026 is unconfirmed; the official FAQ was blocked.
- No source on how any of these platforms counts unplanned outdoor rides against the plan, other than Garmin using all Connect activities.

## Strength training integration

### Takeaway
SYSTM includes strength (bodyweight), yoga, mobility and mental training in its subscription. Humango and Athletica program strength. Garmin Cycling Coach, Zwift, TrainerRoad and Xert do not integrate strength into the cycling plan.

### Cited Findings
- SYSTM includes bodyweight strength and yoga, plus running, swimming, mobility and mental training. Wahoo has a "Focused Strength Training" help article. — [LeCoach](https://lecoach.app/best-ai-cycling-coach); [BikeRadar (2023)](https://www.bikeradar.com/advice/buyers-guides/wahoo-systm-guide); [Wahoo support Focused Strength Training](https://support.wahoofitness.com/hc/en-us/articles/4406401932050-Focused-Strength-Training)
- Athletica has over 200 HYROX and strength sessions. — [Project Summit](https://projectsummit.app/compare/adaptive-cycling-training-apps)
- Humango covers multi-sport including strength; one vendor table calls this "partial". — [Transition](https://www.transition.fun/blog/transition-vs-tridot-athletica-humango-ai-endurance-trainingpeaks); [LeCoach](https://lecoach.app/best-ai-cycling-coach)
- CyclingCoach AI: strength only on Pro and Elite tiers. LeCoach: its own strength plan. Zwift: none found. TrainerRoad: add it yourself. — [LeCoach](https://lecoach.app/best-ai-cycling-coach)

### Inferences
- Nobody documents anchoring gym sessions so that hard bike days are kept clear of them (our gym anchoring). Strength is generally a library or a parallel track.

### Gaps
- Whether SYSTM's strength sessions are placed inside cycling plans relative to hard days is unconfirmed.

## Outdoor workouts on head units; outdoor-only riders

### Takeaway
Garmin is the strongest choice for riders who only ride outdoors: Coach plans and DSW run natively on the Edge, but they need heart rate and power. SYSTM sends structured workouts to Wahoo ELEMNT units (BOLT/ROAM/ACE). SYSTM, Zwift and most AI coaches are indoor-first or route outdoor workouts via Garmin Connect, Zwift or Intervals.icu.

### Cited Findings
- SYSTM workouts can be sent to ELEMNT BOLT V2 or ROAM V2 and done outside (2023). A Wahoo support article covers planned workouts on ELEMNT ACE, BOLT 3 and ROAM 3, and another covers exporting SYSTM planned workouts to Zwift. — [BikeRadar (2023)](https://www.bikeradar.com/advice/buyers-guides/wahoo-systm-guide); [Wahoo support ELEMNT planned workouts](https://support.wahoofitness.com/hc/en-us/articles/22710662013458); [Export SYSTM to Zwift](https://support.wahoofitness.com/hc/en-us/articles/26738989364882) (titles only; pages 403)
- Garmin Cycling Coach works on Edge 540/840 series, 550, 850, 1040 series, 1050, 1060, Explore 3 series and MTB. Full benefit requires a compatible Edge, an HR monitor or watch, and a power meter. The Edge 530 has no documented DSW. — [AdaptCycling](https://www.adaptcycling.com/guides/garmin-edge-training-plan)
- Zwift relies on Garmin, Hammerhead and Wahoo to deliver outdoor rides. Athletica delivers via the Velocity partner platform. Humango syncs to Zwift. LeCoach goes direct to Garmin and via Intervals.icu to Zwift and Wahoo. — [LeCoach](https://lecoach.app/best-ai-cycling-coach)
- TrainerDay Coach Jack exports to Garmin Connect and TrainingPeaks. — [TrainerDay forum](https://forums.trainerday.com/t/coach-jack-beta-custom-plan-creator/851)

### Inferences
- Pushing workouts to Edge or Bolt units is table stakes. The differentiator is adapting to outdoor rides that were not planned, which no source documents well apart from Garmin's activity-based DSW.

### Gaps
- Whether SYSTM workouts now push to Garmin Edge directly in 2026 is unconfirmed.

## Evidence and transparency; validation of readiness scores

### Takeaway
No peer-reviewed validation exists of Garmin Training Readiness, or of any vendor readiness score, as a predictor of training outcomes. Garmin's overnight HRV agrees with ECG reasonably well as a weekly trend but poorly for single nights. Most adaptive engines do not disclose their rules.

### Cited Findings
- No peer-reviewed validation of Training Readiness was found. The HRV evidence is mixed. A study of five wearables against ECG over 536 nights (13 adults) found single-night readings unreliable (about 10.5% error on a Fenix 6), with weekly trends more trustworthy; the Fenix 6 predates HRV Status. A 2022 Forerunner 245 study showing 24% accuracy is disputed on methods (only 3 minutes measured before sleep). A 2023 Vivoactive 4 study in cardiac patients was favourable. — [the5krunner HRV Status](https://the5krunner.com/garmin-features/physiology/hrv-status/); [WeLoveCycling on Garmin HRV accuracy (Mar 2024)](https://www.welovecycling.com/uk/2024/03/06/how-accurate-are-garmin-hrv-measurements-compared-to-the-gold-standard/)
- A critique ("Training Readiness – Not Accurate", Aug 2023) raises concerns about Garmin HRV during deep sleep, based on Quantified Scientist analysis against PSG. — [the5krunner (Aug 2023)](https://the5krunner.com/2023/08/02/garmin-training-readiness-not-accurate-heres-why/)
- Zwift has not disclosed how red-day sessions change. — [Gear and Grit](https://gearandgrit.com/zwift-fall-2026-update-whoop-watt-lock/)
- Cycling Weekly warns that recreational cyclists "risk becoming too reliant on AI". — [Cycling Weekly](https://www.cyclingweekly.com/news/gadget-knows-best-how-are-ai-coaching-platforms-changing-how-we-train)
- TrainerRoad lets users reject an adjustment, which is a transparency feature. — [Project Summit](https://projectsummit.app/compare/adaptive-cycling-training-apps)

### Inferences
- Explaining in the app why a session changed, and treating single-night HRV as noisy (using trends instead), would be defensible differentiators backed by this evidence.

### Gaps
- No validation studies were found for the WHOOP Recovery-based Zwift adjustments, JOIN Readiness, or Humango and Athletica adaptation.

## Price, known weaknesses, reviews, and new LLM coaches (2025-2026)

### Takeaway
Prices (late 2026): SYSTM about $17.99/month or $179.99/year. Zwift €19.99/month (LeCoach also cites a higher "Plus" tier). Garmin Coach is free, and Connect+ is $6.99/month. Humango $16.99-28.99/month. Athletica $19.90/month. JOIN €16.99/month. TrainerDay $4.99/month. In 2025-2026 a wave of small LLM coaches built on Intervals.icu has launched, and some have already closed.

### Cited Findings
- Price list as of Nov 2026 (from a competitor's page): SYSTM $17.99/month or $179.99/year (Pro). Zwift €19.99/month or €199.99/year; "Zwift Plus" €29.99/month. JOIN €16.99/month or €119.99/year. TrainerRoad $21.99/month or $209.99/year. Athletica $19.90/month or $189/year. Humango $16.99-28.99/month or $155.99-264.99/year. Xert $14.99/month or $99.95/year. FasCat $34.99/month. CyclingCoach AI $19.99-49.99/month. LeCoach €7.99/month. — [LeCoach](https://lecoach.app/best-ai-cycling-coach)
- Older SYSTM price: $14.99/month or $149/year via Wahoo X (Oct 2023). — [BikeRadar (2023)](https://www.bikeradar.com/advice/buyers-guides/wahoo-systm-guide)
- TrainerDay Pro: $4.99/month or $3.33/month billed annually (Cycling Weekly's older review headline says $3.99). Weaknesses: not much variety in the sessions it picks, and a repetitive progression of the same workouts. — [AdaptCycling](https://www.adaptcycling.com/guides/trainerroad-vs-trainerday); [Cycling Weekly TrainerDay review](https://www.cyclingweekly.com/fitness/trainerday-review-affordable-access-to-personalised-training-plans-for-just-dollar399-a-month); [TrainerDay forum](https://forums.trainerday.com/t/my-experience-with-my-first-coach-jack-plan/62827)
- Weaknesses named in reviews: SYSTM has no chat and no recovery-data input, and plans are fixed. Zwift has no chat and no strength. Garmin's Active Intelligence is beta and its insights are weak. Athletica's chat doesn't change the plan. — [LeCoach](https://lecoach.app/best-ai-cycling-coach); [CyclingCoachAI](https://cyclingcoachai.com/trainerroad-vs-wahoo-systm/); [AthleteData](https://www.athletedata.health/guides/garmin-coach-vs-ai-coach)
- New LLM-based coaches (dates per LeCoach): Coach Watts (Dec 2025), Montis (Dec 2025), PlanWatts (Jan 2026, credit-based), IntervalCoach (Jan 2026; chat capped at 20 or 200 messages a month), MyTrainPal (Feb 2026), RestOrTrain (Apr 2026; Android Sept 2026), LeCoach (connects Garmin, Whoop, Oura and Apple Health; its chat can change the plan). Spoked shut down in summer 2026, and Intervals.pro closed on 12 Oct 2026. — [LeCoach](https://lecoach.app/best-ai-cycling-coach); [the5krunner RestOrTrain (20 Sep 2026)](https://the5krunner.com/2026/09/20/restortrain-ai-training-app/)
- Lean Race Plan launched 30 Nov 2026, with plans manageable through ChatGPT or Claude. — [NowFound](https://nowfound.app/launch/lean-race-plan-cycling-training-plans-you-can-manage-through)
- A do-it-yourself trend: riders use Claude or ChatGPT (including Claude Code) as a coach that writes workouts to Intervals.icu or TrainingPeaks. — [AthleteData Claude cycling coach](https://www.athletedata.health/guides/claude-cycling-coach); [You, Me & Cycling](https://youmecycling.com/en/equipment/your-own-ai-cycling-coach-with-claude-code/)
- Other recovery-driven tools: Zwoop (Zwift workouts from the WHOOP score) and PushWatts (syncs via Intervals.icu). — [Zwoop](https://zwoop.me/); [PushWatts](https://pushwatts.com/)

### Inferences
- The LLM-coach market is crowded and churning (several closures in 2026). Most products add a chat layer over Intervals.icu rather than a distinct periodisation engine.

### Gaps
- Current Humango pricing and tiers were not confirmed from Humango's own site. Enduco pricing was not found. "Sistema" was not found.
- Wahoo has made no official 2025-2026 "AI or adaptive plan" announcement that this research could find.

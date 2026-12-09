# TrainerRoad's training system (state as of late 2026)

Research date: 9 December 2026. Main change in this period: **"TrainerRoad AI"** launched on 21-22 January 2026. It replaced the older stepwise Adaptive Training and Progression Levels logic with a simulation engine. Anything below that refers to the pre-2026 Adaptive Training model is marked **[older]**. Direct fetches of TrainerRoad forum threads mostly returned 403 errors. The forum material below comes from the `.md` versions of threads that loaded and from search snippets.

## 1. Plan Builder: how blocks are built

### Takeaway
Plan Builder builds Base, then Build, then Specialty, working back from an A/B/C event (or a discipline goal). It sizes volume from your ride history and a five-step "Training Approach" setting (Conservative to Aggressive), and that setting now carries most of what the old Low/Mid/High tiers did. Recovery comes at the end of each 3-4 week mesocycle. The specialty phase is chosen by event type. Masters riders get the same structure with only 2 intense days a week.

### Cited Findings
- Plan Builder has 6 steps. (1) Sync history from Garmin Connect or Strava; without history the plan adjusts as you train. (2) Goal and start date. (3) Events or discipline goal. (4) Training approach: Conservative, Moderate, Balanced (the recommended default), Demanding or Aggressive. (5) Schedule: a recommended weekly outline you can edit. (6) Name, review and add to the Calendar. — [TrainerRoad Support: Plan Builder Overview](https://support.trainerroad.com/hc/en-us/articles/360037923191-Plan-Builder-Overview) (no "updated" date; newest screenshot dated 9 June 2025)
- Phases: Base builds aerobic fitness; Build develops discipline-specific fitness and raises sustainable workload; Specialty is a demanding, discipline-specific final block. If there is extra time before the event, the plan alternates Base and Build. TrainerRoad says its "Base is not traditional easy Z1/Z2 training". — [Plan Builder Overview](https://support.trainerroad.com/hc/en-us/articles/360037923191-Plan-Builder-Overview)
- The marketing page recommends Sweet Spot Base as the most efficient base approach. — [TrainerRoad Cycling Training Plans](https://www.trainerroad.com/cycling-training-plans)
- Polarized plans are "not currently available" in Plan Builder. — [Plan Builder Overview](https://support.trainerroad.com/hc/en-us/articles/360037923191-Plan-Builder-Overview)
- Standard (off-the-shelf) plans run 28 weeks. Plan Builder makes custom-length plans timed to an event, up to two years ahead. — [Cycling Training Plans](https://www.trainerroad.com/cycling-training-plans)
- Volume tiers on the plans page: Low is about 3 structured workouts a week, Mid about 5, High about 6. — [Cycling Training Plans](https://www.trainerroad.com/cycling-training-plans)
- A third-party review (Sept 2026), reading the help centre, says Plan Builder takes A/B/C events and Low/Mid/High volume, and plans start at about 3 h/week. — [aitoolsbakery review](https://aitoolsbakery.com/blog/trainerroad-review/)
- The Plan Builder support article itself gives no Low/Mid/High tiers or hours. It says volume comes from "your capabilities, goal, and training approach". Settings allow 2 to 6 workouts per week. — [Plan Builder Overview](https://support.trainerroad.com/hc/en-us/articles/360037923191-Plan-Builder-Overview)
- Mesocycles "usually" last 3-4 weeks with a recovery period at the end of each. The blog also mentions "regularly scheduled recovery weeks and easier workout days". A "Check Volume" button re-runs the Schedule step with an updated recommendation. — [TrainerRoad blog: How TrainerRoad plans are built and adapt to you](https://www.trainerroad.com/blog/how-trainerroad-plans-are-built-and-adapt-to-you/) (published 6 May 2025, updated 22 Jan 2026)
- Users can also adjust difficulty per zone (Endurance through Anaerobic) to make workouts easier or harder in specific zones. — [How TrainerRoad plans are built](https://www.trainerroad.com/blog/how-trainerroad-plans-are-built-and-adapt-to-you/)
- Event priority:
  - A events get a full taper before and a recovery week after, ideally 12 weeks apart.
  - B events get a taper in the event week.
  - C events don't change the plan; treat them like a hard workout.
  - Events added later are absorbed automatically. —
  [Plan Builder Overview](https://support.trainerroad.com/hc/en-us/articles/360037923191-Plan-Builder-Overview)
- Masters: plans have "one less intense day per week"; set 2 intense days per week in Settings. — [Plan Builder Overview](https://support.trainerroad.com/hc/en-us/articles/360037923191-Plan-Builder-Overview)
- Specialty plans by event:
  - Road: Climbing Road Race, Criterium, Gran Fondo, Rolling Road Race, Time Trial.
  - Triathlon: Sprint, Olympic, Half and Full distance.
  - Off-road: XC Marathon, XC Olympic, Cyclocross, Gravity, Short Track XC. —
  [Cycling Training Plans](https://www.trainerroad.com/cycling-training-plans)
- The goal decides which energy systems are emphasised; for example, Gran Fondo and endurance goals stress sustained power and endurance workouts. — [How TrainerRoad plans are built](https://www.trainerroad.com/blog/how-trainerroad-plans-are-built-and-adapt-to-you/)
- Triathlon example: the Full-Distance Base plan runs 8-14 h/week in 8-week blocks. — [aitoolsbakery review](https://aitoolsbakery.com/blog/trainerroad-review/)

### Inferences
- The old named Build variants (Sustained Power, General, Short Power Build) are not named on the current plans page. Event choice and the Training Approach slider now appear to set the emphasis. The Base, Build, Specialty skeleton is unchanged.
- In late 2026, volume is described more by workout count plus the Training Approach than by fixed hour tiers.

### Gaps
- Exact current phase lengths (for example whether Base, Build and Specialty are still roughly 6+6 / 8 / 8 weeks) are not stated in any current official source I could reach.
- I found no official description of the exact recovery-week pattern (3:1 vs 2:1, and whether masters plans differ).
- I could not confirm whether the 2026 Training Approach fully replaced Low/Mid/High inside Plan Builder or sits alongside it. Sources disagree, as noted above.

## 2. Adaptive Training and TrainerRoad AI: how the plan adapts

### Takeaway
Since January 2026, workout choice is driven by a simulation engine. It re-simulates a rolling 4-week "Simulation Window" after every ride or Calendar edit, and it no longer picks workouts mainly by Progression Levels. Inputs are power, heart rate (where available), post-workout RPE surveys (now with heat and menstrual-cycle flags), and your schedule. No source I found shows TrainerRoad ingesting HRV, sleep or wearable readiness data.

### Cited Findings
- TrainerRoad AI launched 21 January 2026 on web, desktop and mobile. — [TrainerRoad blog: What is TrainerRoad AI](https://www.trainerroad.com/blog/what-is-trainerroad-ai-get-faster-with-predictive-cycling-training/); timeline at [Paincave](https://www.paincave.io/blog/indoor-season-2026-zwift-rouvy-trainerroad)
- The earlier version adjusted workouts stepwise after each session. The current version "runs hundreds of simulations" to choose the next workout and re-simulates the 4-week window after each completed session or Calendar edit. — [TrainerRoad blog: What's New With TrainerRoad AI](https://www.trainerroad.com/blog/whats-new-with-trainerroad-ai/) (21 Jan 2026, updated 23 Jun 2026)
- Workout selection "no longer relies on Progression Levels"; simulations choose workouts instead. The system reads execution in more detail: interval completion, time in zone, intensity changes, shortened or extended efforts. Displayed Progression Levels can move by about ±0.1-0.3 even when a workout is done as planned. — [What's New With TrainerRoad AI](https://www.trainerroad.com/blog/whats-new-with-trainerroad-ai/)
- Inputs named by TrainerRoad: power, heart rate ("when available", for fatigue detection), RPE survey feedback, schedule, recovery needs and goals. HRV and sleep are not mentioned. — [What's New With TrainerRoad AI](https://www.trainerroad.com/blog/whats-new-with-trainerroad-ai/); [How TrainerRoad plans are built](https://www.trainerroad.com/blog/how-trainerroad-plans-are-built-and-adapt-to-you/)
- On the Garmin comparison page, TrainerRoad describes its own selection only as simulating workouts "using your own rides". There is no claim of using HRV or sleep. — [TrainerRoad blog: TrainerRoad vs Garmin Connect+](https://www.trainerroad.com/blog/?p=76194)
- A search-engine summary claimed this page says TrainerRoad AI uses HRV and sleep. The fetched page did not support that. Forum feature requests for Whoop, Oura and Garmin readiness integration remain open (one from Aug 2025). — [Integration with Whoop/Oura thread](https://www.trainerroad.com/forum/t/integration-with-whoop-oura/89515); [Incorporating Garmin Training Readiness thread](https://www.trainerroad.com/forum/t/incorporating-garmin-training-readiness-data-into-tr/115381); [Body battery integration thread](https://www.trainerroad.com/forum/t/body-battery-similar-integration/113385)
- Road.cc's 2026 review lists "Ignores heart rate data" as a con. — [road.cc review, 31 May 2026](https://road.cc/review_v2/trainerroad-subscription-monthly)
- 2026 feature set:
  - **Predicted Difficulty**: likelihood of Easy, Moderate, Hard, Very Hard, Maximal or Fail.
  - **Workout Extension**: adds time in zone once you near the top of a zone's difficulty.
  - **Predictive Fatigue Detection**: detects current and predicted fatigue and suggests recovery days, which you can accept or revert.
  - **AI Workouts**: pick discipline, duration and format, optionally recurring.
  - **Training Approach** slider.
  - **Dynamic Endurance**.
  - **Workout Alternates**: similar, easier, harder, shorter or longer; choosing one re-simulates.
  - **Power Records**.
  - **AI-powered TrainNow**. —
  [What's New With TrainerRoad AI](https://www.trainerroad.com/blog/whats-new-with-trainerroad-ai/)
- Help-centre details, via a Sept 2026 review:
  - Predicted Difficulty is informational only and does not change the plan.
  - Athlete Levels (1-10 per zone) drop after an FTP increase by design.
  - Fatigue Detection marks days yellow or red using workouts, outside activities and surveys. This is the successor to the older "Red Light Green Light".
  - Accepting a rest-day swap cannot be undone.
  - TrainNow gives 3 suggestions (Endurance, Climbing, Attacking) and ignores periodization and recovery weeks. —
  [aitoolsbakery review](https://aitoolsbakery.com/blog/trainerroad-review/)
- The source above says accepting a rest-day swap cannot be undone, but TrainerRoad's blog says suggested recovery days can be accepted or reverted. — [aitoolsbakery](https://aitoolsbakery.com/blog/trainerroad-review/) vs [What's New With TrainerRoad AI](https://www.trainerroad.com/blog/whats-new-with-trainerroad-ai/)
- AI FTP Detection 3.0 detects FTP from existing power files, so the fixed 10-ride calibration is no longer required. New users take a single ramp test. **AI FTP Prediction** projects where FTP will land and when the next detection is due. — [What's New With TrainerRoad AI](https://www.trainerroad.com/blog/whats-new-with-trainerroad-ai/)
- Detection runs about every 28 days and uses all rides with power data: indoor or outdoor, structured or unstructured. — [TrainerRoad Support: How to Use AI FTP Detection](https://support.trainerroad.com/hc/en-us/articles/4415864080155-How-to-Use-AI-FTP-Detection)
- A 2026 review still cites the help centre saying detection needs imported data or 10 indoor workouts. That may be stale relative to 3.0. — [aitoolsbakery review](https://aitoolsbakery.com/blog/trainerroad-review/)
- 1 July 2026: Heat and Menstrual Cycle options were added to the post-workout survey, to help the AI tell a bad day from a real fitness change. — [Paincave](https://www.paincave.io/blog/indoor-season-2026-zwift-rouvy-trainerroad)
- Time off can be added to the Calendar at any time. Moving a workout or adding a rest day triggers re-simulation. Illness is not addressed specifically in the AI launch post. — [What is TrainerRoad AI](https://www.trainerroad.com/blog/what-is-trainerroad-ai-get-faster-with-predictive-cycling-training/); [Plan Builder Overview](https://support.trainerroad.com/hc/en-us/articles/360037923191-Plan-Builder-Overview)
- **[older]** Adaptive Training (the pre-2026 system) launched in beta and was then rolled out generally after the beta. It used survey ratings and Progression Levels per zone to raise or lower workouts stepwise. — [road.cc: TrainerRoad launches Adaptive Training](https://road.cc/content/tech-news/trainerroad-launches-adaptive-training-281199); [road.cc: rolls out after beta success](https://road.cc/content/tech-news/trainerroad-rolls-out-adaptive-training-after-beta-success-287713); [Cyclingnews: machine-learning-based plans](https://www.cyclingnews.com/news/trainerroad-launches-machine-learning-based-training-plans)

### Inferences
- The control loop is now model-predictive: a 4-week horizon is simulated and workouts are chosen to hit a target difficulty. Progression Levels are kept as a display metric, not as the selection mechanism.
- Readiness comes only from training data plus subjective surveys. There is no morning HRV or sleep input. This is a clear point of comparison for any planner that uses wearables.

### Gaps
- I found no published algorithm details or objective function for the simulator.
- I could not access exact dates for the older "Red Light Green Light" launch, the original Progression Levels, or the first AI FTP Detection launch (forum and press pages returned 403 or showed no date).
- I found no official text on what happens after a missed workout (whether it is skipped and the plan re-simulated, or rescheduled). The blog only says plans recalculate "as life happens".

## 3. Availability handling

### Takeaway
Availability is expressed as workouts per week (2-6), the number of intense days, and drag-and-drop day placement. Duration changes are made per workout (shorten, or swap to a shorter Alternate), and long rides are capped with Dynamic Endurance. I found no per-day time budget that the planner fills automatically.

### Cited Findings
- Step 5 of Plan Builder recommends a weekly outline. Workouts are dragged to preferred days, with warnings if they are too close together. Settings allow 2-6 workouts per week and a chosen number of intense days. — [Plan Builder Overview](https://support.trainerroad.com/hc/en-us/articles/360037923191-Plan-Builder-Overview)
- Changing days or intense days per week can trigger a too-much-load warning. "Restore Schedule" returns to the original recommendation. Workouts can be shortened, but changes that would hurt your goals show a warning banner. — [Plan Builder Overview](https://support.trainerroad.com/hc/en-us/articles/360037923191-Plan-Builder-Overview)
- Dynamic Endurance: you set a maximum duration for long endurance rides, and they scale toward that cap as fitness improves. Easy spins are unaffected. — [What's New With TrainerRoad AI](https://www.trainerroad.com/blog/whats-new-with-trainerroad-ai/)
- Training Approach can be lowered "when time, energy, or sleep are limited". The launch post describes no dedicated time-budget setting. — [What's New With TrainerRoad AI](https://www.trainerroad.com/blog/whats-new-with-trainerroad-ai/)
- Workout drag-and-drop between days on the mobile app (previously desktop-only) arrived in 2026, according to a user forum post. — [Forum: New version (Feb 2026)](https://www.trainerroad.com/forum/t/new-version-feb-2026/111835) (user report; via search snippet)
- Any Calendar edit, for example moving a workout mid-week, re-simulates the next 4 weeks. — [What is TrainerRoad AI](https://www.trainerroad.com/blog/what-is-trainerroad-ai-get-faster-with-predictive-cycling-training/)

### Inferences
- TrainerRoad's design favours a fixed number of quality sessions plus capped endurance. It does not grow the plan to fill all available time. For riders who want every available hour used, the levers are more workouts per week, a higher Training Approach, longer Alternates, and a higher Dynamic Endurance cap.

### Gaps
- No source confirms whether TrainerRoad accepts minutes-per-day availability or lengthens workouts to fill a time slot automatically.

## 4. Outdoor riding support

### Takeaway
Structured "Outside" workouts can be pushed to Garmin, Wahoo, Hammerhead and Apple Watch. TrainerRoad says outdoor rides, including unstructured ones, feed AI FTP Detection and re-simulation. In practice, outdoor riders were the most affected group in 2026: a June 2026 bug made workouts too easy and predicted FTP fall for riders doing structured workouts outdoors, and no fix had been confirmed by the latest posts I found.

### Cited Findings
- Structured workouts sync to Garmin, Wahoo, Hammerhead and Apple Watch via Ride Sync. Without a power meter, RPE descriptions are used instead of power targets. Outside versions run 15-60 min longer than the indoor ones. There is no separate library of outside workouts ("Not yet"). Apple Watch handles outside workouts only. Unstructured rides recorded in Apple Health do not sync to TrainerRoad. — [aitoolsbakery review (help centre summary)](https://aitoolsbakery.com/blog/trainerroad-review/); [TrainerRoad Support: Outside Workouts](https://support.trainerroad.com/hc/en-us/articles/360024352332-Outside-Workouts)
- Long Sunday endurance rides are recommended outdoors. Moved indoors, they become Solo Rides with the same targets. — [Plan Builder Overview](https://support.trainerroad.com/hc/en-us/articles/360037923191-Plan-Builder-Overview)
- TrainerRoad says outside rides, group rides and weekend rides feed recommendations, and adding one triggers re-simulation. — [What is TrainerRoad AI](https://www.trainerroad.com/blog/what-is-trainerroad-ai-get-faster-with-predictive-cycling-training/)
- AI FTP Detection uses unstructured outdoor rides with power. — [Support: AI FTP Detection](https://support.trainerroad.com/hc/en-us/articles/4415864080155-How-to-Use-AI-FTP-Detection)
- Road.cc (May 2026) says TrainerRoad doesn't count outdoor rides without power data, even hard heart-rate-based efforts. It found the platform suits XC, cyclocross and gravel better than long events and struggled to fit a 600 km audax. Power-meter differences can't be normalised. — [road.cc review](https://road.cc/review_v2/trainerroad-subscription-monthly)
- Forum thread "Workouts too easy / FTP declining when training outdoors — known issue being worked on":
  - Opened 6 June 2026. Staff confirmed a bug on 8 June and called it "top priority" on 9 June.
  - It affects structured TR workouts done outdoors; a user reports unstructured outdoor rides don't trigger it.
  - No root cause was published and no fix date given. Workarounds: harder Alternates or manual FTP. —
  [TrainerRoad forum thread](https://www.trainerroad.com/forum/t/workouts-too-easy-ftp-declining-when-training-outdoors-known-issue-being-worked-on/113875)
- A related 2026 thread is titled "AI FTP - Not Accurate For Those Training Outside". — [forum](https://www.trainerroad.com/forum/t/ai-ftp-not-accurate-for-those-training-outside/112378) (title only)
- **[older]** Before 2026, staff said Wahoo outside workouts got no Adaptive Training credit, Garmin structured rides sometimes scored as struggle or fail, and unstructured rides were not used for progression. — [forum: Unstructured outdoor rides and adaptive training](https://www.trainerroad.com/forum/t/unstructured-outdoor-rides-and-adaptive-training-progresssion/59307); [forum: What is the real problem with TR / Wahoo](https://www.trainerroad.com/forum/t/what-is-the-real-problem-with-tr-wahoo-adaptive-training/60319/96)
- **[older]** Outside Workouts were introduced around 2019. — [DC Rainmaker, Apr 2019](https://dcrainmaker.com/2019/04/trainerroad-workouts-integration.html); [Forum: Introducing Outside Workouts](https://www.trainerroad.com/forum/t/introducing-outside-workouts/14411.md)

### Inferences
- Outdoor-only riders and riders without a power meter are poorly served. Rides without power don't count, and in mid-2026 structured outdoor execution was being misread.

### Gaps
- I could not confirm whether the June 2026 outdoor bug was fixed by December 2026.

## 5. Strength training and non-cycling fatigue

### Takeaway
There is no built-in strength programming in Plan Builder. Strength sessions are not factored into plan generation unless the rider logs them manually. Outside activities (runs and other logged activities) do feed Fatigue Detection.

### Cited Findings
- A forum answer says Plan Builder does not take strength training into account; it must be entered manually. — [Forum: Strength training and plan builder](https://www.trainerroad.com/forum/t/strength-training-and-plan-builder/89213/2)
- A feature request "Add strength training to plans" was posted 25 Nov 2025. — search snippet referencing the [strength-training tag](https://www.trainerroad.com/forum/tag/strength-training/14)
- Fatigue Detection uses workouts, outside activities and surveys. Runs are imported from Strava or Garmin, with load estimated from RPE or HR. — [aitoolsbakery review](https://aitoolsbakery.com/blog/trainerroad-review/)
- In a Feb 2026 thread, staff attributed a user's failed VO2 session partly to "extra strength training and a 3-hour ride during the recovery week". This shows staff consider gym load, but the user has to manage it. — [Forum: Mounting Frustration with the AI Update](https://www.trainerroad.com/forum/t/addressed-mounting-frustration-with-the-ai-update/111033)

### Gaps
- I found no official 2026 announcement of strength plans or gym-day scheduling.

## 6. Evidence base and transparency

### Takeaway
TrainerRoad's claims rest on its own large dataset (marketing cites more than 250 million workouts). It publishes no accuracy metrics, no validation method, and no peer-reviewed or independent validation of AI FTP Detection or the simulation engine. Evidence is vendor claims plus forum anecdotes.

### Cited Findings
- The AI was "developed and trained in-house using over 250 million workouts" (marketing). — via search summary of TrainerRoad pages, [aitoolsbakery](https://aitoolsbakery.com/?p=18457)
- The launch post says the AI was trained on "massive cycling data sets" with no volume, validation method or accuracy metrics. — [What is TrainerRoad AI](https://www.trainerroad.com/blog/what-is-trainerroad-ai-get-faster-with-predictive-cycling-training/)
- "What's New" offers no accuracy metrics or independent testing, only two beta-tester testimonials (for example 3.99 to 4.2 W/kg). — [What's New With TrainerRoad AI](https://www.trainerroad.com/blog/whats-new-with-trainerroad-ai/)
- The claim that TrainNow produced "50.8% fewer workouts failed" has no published method. — [aitoolsbakery](https://aitoolsbakery.com/blog/trainerroad-review/)
- No independent validation of AI FTP Detection was found. Forum comparisons are mixed: some near test values, some reports of overestimation, and one YouTuber's AI FTP about 10 W above his best 60-minute power. — [Forum: AI FTP detection overestimating](https://www.trainerroad.com/forum/t/ai-ftp-detection-overestimating/75986.md?page=2); [Forum: Anyone field testing the AI FTP number?](https://www.trainerroad.com/forum/t/anyone-field-testing-the-ai-ftp-number/111542.md?page=4); [Support: AI FTP Detection](https://support.trainerroad.com/hc/en-us/articles/4415864080155-How-to-Use-AI-FTP-Detection)
- Road.cc found the FTP prediction inaccurate and initially "overly ambitious", settling over time. — [road.cc](https://road.cc/review_v2/trainerroad-subscription-monthly)

### Inferences
- All performance claims should be treated as uncontrolled vendor data: self-selected users, no control group, no published methods.

### Gaps
- No peer-reviewed or third-party validation was found.

## 7. Price, platforms, integrations

### Takeaway
$21.99/month or $209.99/year (USD) with a single tier, no free trial (30-day money-back guarantee instead) and no pause. It runs on Windows, Mac, iOS, Android and web. It sends workouts to Zwift (since Feb 2025) and Rouvy (since Sept 2026). There is no native Intervals.icu sync, and TrainingPeaks is one-way inbound.

### Cited Findings
- Price as of October 2026: $21.99/month, $209.99/year, 30-day money-back guarantee. — [Paincave](https://www.paincave.io/blog/indoor-season-2026-zwift-rouvy-trainerroad)
- Further terms as of Sept 2026: one plan, no family or student discounts, charged in USD, no free trial, no pause. — [aitoolsbakery](https://aitoolsbakery.com/blog/trainerroad-review/)
- UK price is about £16/month, set in USD. — [road.cc](https://road.cc/review_v2/trainerroad-subscription-monthly)
- Zwift integration has run since 11 Feb 2025. The Rouvy integration (1 Sept 2026):
  - Both subscriptions are needed.
  - Only indoor cycling workouts transfer.
  - Rides use ERG mode at your TrainerRoad FTP, with intensity capped at 150% of target.
  - Rides sync back within minutes. —
  [Paincave](https://www.paincave.io/blog/indoor-season-2026-zwift-rouvy-trainerroad)
- Zwift: FTP doesn't sync and the intensity cap is 125%. — [aitoolsbakery](https://aitoolsbakery.com/blog/trainerroad-review/)
- Zwift completed its acquisition of Rouvy in April 2026. — [aitoolsbakery](https://aitoolsbakery.com/blog/trainerroad-review/) (citing Zwift's newsroom; not independently verified)
- Sync partners: Zwift, Garmin (up to 5 years of history), Strava, Wahoo, Hammerhead, TrainingPeaks, Apple Watch, Final Surge, TriDot, Dropbox.
  - TrainingPeaks is one-way: coach workouts sync in 4 times a day and completed rides go out, but TrainerRoad workouts can't be exported to TrainingPeaks.
  - Not supported: Peloton, Apple TV, Chromebook. —
  [aitoolsbakery](https://aitoolsbakery.com/blog/trainerroad-review/)
- There is no native Intervals.icu sync; the forum feature request is long-running. Workarounds are Strava (subject to rate limits), Dropbox, and the open-source tp2intervals tool. — [Forum: Feature Request - Ride Sync with Intervals.icu](https://www.trainerroad.com/forum/t/feature-request-ride-sync-with-intervals-icu/64133); [Forum: How to push TR activities to intervals.icu](https://www.trainerroad.com/forum/t/how-to-push-tr-activities-to-intervals-icu/114468); [tp2intervals on GitHub](https://github.com/freekode/tp2intervals)
- Store ratings: App Store 4.9 (about 21.4k ratings), Google Play 4.7 (about 9.2k). — [aitoolsbakery](https://aitoolsbakery.com/blog/trainerroad-review/)

### Gaps
- I did not check pricing directly on trainerroad.com; figures come from two third-party sources that agree with each other.

## 8. Known weaknesses and user complaints

### Takeaway
Since the January 2026 AI launch, the main complaints are:
- FTP changes and miscalibration after the switch.
- Workout difficulty swinging between too easy and too hard.
- Loss of manual control and transparency.
- Recovery weeks that are less easy than before.
- Outdoor-rider bugs.
- No HRV or wearable input.
- No strength integration.
- Weak handling of very long events.
- No Intervals.icu sync.

Defenders say the forum complainers are a vocal minority.

### Cited Findings
- Feb 2026 thread, "Mounting Frustration with the AI Update":
  - FTP drops after recalibration (for example 316 to 309 W, and another user down 20 W).
  - Threshold workouts too easy, then VO2 too hard.
  - Workout levels jumping (7, then 5.4, then 6.7).
  - Recovery weeks now contain endurance rides near current level rather than very easy rides.
  - Conservative is too easy but Balanced too hard.
  - Riders feel they have lost the old flexible model.
  - Users with large FTP gains struggle most.
  - The only staff reply was account-specific; no fix was promised. —
  [Forum thread](https://www.trainerroad.com/forum/t/addressed-mounting-frustration-with-the-ai-update/111033)
- Other 2026 threads (titles and snippets): "TR AI update - I am failing my workouts"; "How to leave TR AI?"; one rider "had to skip almost every 2026 workout" as too conservative; another says the AI doesn't detect easy workouts when riders rarely rate above "moderate". Others push back: "Am I the only one not unhappy with the new TR AI?". — [failing workouts](https://www.trainerroad.com/forum/t/tr-ai-update-i-am-failing-my-workouts/111202); [How to leave TR AI](https://www.trainerroad.com/forum/t/how-to-leave-tr-ai/111031); [Am I the only one not unhappy](https://www.trainerroad.com/forum/t/am-i-the-only-one-not-unhappy-with-the-new-tr-ai/111244); [Six Month Review](https://www.trainerroad.com/forum/t/my-six-month-review-and-opinion-of-tr-ai-okay-but-also-not/113957)
- A forum poll, "TrainerRoad AI - for better or for worse?", exists; its results were not accessible (403). — [poll](https://www.trainerroad.com/forum/t/poll-trainerroad-ai-for-better-or-for-worse/114298)
- Road.cc (31 May 2026) scored it 8/10.
  - Pros: effective workouts, AI adjustments "appear to work", easy to adjust.
  - Cons: ignores HR data, inaccurate FTP prediction, slow to load, indoor focus.
  - The AI can be overly cautious early in a block, and its intensity bias may leave endurance preparation incomplete. —
  [road.cc](https://road.cc/review_v2/trainerroad-subscription-monthly)
- The outdoor structured-workout bug of June 2026 is described in section 4. — [forum](https://www.trainerroad.com/forum/t/workouts-too-easy-ftp-declining-when-training-outdoors-known-issue-being-worked-on/113875)

### Inferences
- **Experienced riders:** they report less control and FTP or level resets. The fixes are the Alternates, the Training Approach slider and manual FTP.
- **Outdoor-only riders:** they depend on having a power meter and were hit by the 2026 bug.
- **Riders who want all their time used:** the system caps by workout count and the Dynamic Endurance limit rather than filling the time available.

### Gaps
- I found no DC Rainmaker or GPLama review of TrainerRoad AI (2026) in searches. Bikeradar and Cycling Weekly 2026 reviews were not found or not checked.
- Forum threads mostly returned 403, so complaint volume and the full staff responses could not be measured.

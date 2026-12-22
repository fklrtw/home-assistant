= Documentation

#outline()

== Recommended length of Stoßlüften

=== Internal surface thermal resistance $R_("si")$

The internal surface thermal resistance $R_("si")$ for vertical indoor walls is typically $0.13 m^2K/W$.

=== Thermal transmittance $U$

- Uninsulated solid brick wall: between $1.6$ and $2.3W/(m²·K)$
- Modern insulated wall: $~0.30 W/(m²·K)$

Determine $U$ from measured values: $U = frac(T_"in" - T_"si", R_"si" * (T_"in" - T_"out"))$

=== Outer wall inner surface temperature

$T_"si" = T_"in" - R_"si" * U * (T_"in" - T_"out")$

#pagebreak()

== Ventilation Necessity Metric & Algorithm Design

=== Overview

The ventilation necessity metric $V in [-1.0, 1.0]$ represents the continuous real-time demand to open or close windows for a given area:

- *$V > 0$ (Pressure to open):* Indicates degraded indoor air quality ($"CO"_2$, high relative humidity, mold risk) or scheduled ventilation events.
- *$V = 0$ (Equilibrium / Neutral):* Indicates satisfactory indoor conditions with no immediate action needed.
- *$V < 0$ (Pressure to close):* Indicates that windows are open and should be closed (recommended ventilation duration elapsed, excessive heat loss, or inclement weather).

=== Decomposition of Pressures

All contributing sub-sensors $s_i in [-1, 1]$ are partitioned dynamically by sign into positive drivers ($s_i >= 0$) and negative inhibitors/closure pressures ($s_i < 0$):

+ *Positive Pressures ($s_i in [0, 1]$):* Independent drivers urging ventilation:
  - $p_("CO"_2)$: Normalized carbon dioxide concentration above `carbon_dioxide_problem_threshold`.
  - $p_("humidity")$: Relative humidity / mold risk urgency.
  - $p_("schedule")$: Scheduled ventilation event window urgency.
  - $p_("time")$: Positive staleness phase of time elapsed since the last proper ventilation ($t > T_("inhibit")$).
  - $p_("temp")$: Opportunity to cool down or heat up toward target temperature.

+ *Negative Pressures / Inhibitors ($s_j in [-1, 0)$):* Inhibitors suppressing unnecessary opening and pressures urging window closure:
  - $n_("duration")$: Progress of the current ventilation cycle against the temperature-dependent recommended Stoßlüften time.
  - $n_("time")$: Recency inhibition phase of time elapsed since the last proper ventilation ($0 <= t < T_("inhibit")$).
  - $n_("AH")$: Outdoor absolute humidity penalty when $"AH"_"out" >= "AH"_"in"$, computed as $-"clamp"(0, 1 - frac("AH"_"in", "AH"_"out"), 1)$.
  - $n_("air")$: Bad outdoor air quality penalty (`bad-outdoor-air`).
  - $n_("weather")$: Inclement weather penalty (`-0.5` for bad weather, `-1.0` for very bad/stormy weather).

=== Time Since Last Ventilation ($V_("time")$)

To enforce at least one proper ventilation interval (open-window duration $> T_("min")$, configured via `minimum_ventilation_duration`, default $5" min"$) every $T_("enforce")$ hours (`ventilation_enforcement_hours`, default $24" h"$), $V_("time")$ uses a $C^1$-smooth piecewise-quadratic curve around the recency inhibition window $T_("inhibit")$ (`ventilation_recency_inhibition_hours`, default $6" h"$):

- If windows are currently open ($"isVentilating" = "true"$) or the area has no window sensors: $V_("time") = 0$.
- If the area has window sensors, but no interval with duration $> T_("min")$ exists in the loaded 7-day history: $V_("time") = 1$ (overdue).
- Otherwise, let $t = max(0, t_("elapsed"))$ be the hours elapsed since the end of the last qualifying ventilation interval:

$ V_("time")(t) = cases(
  -(1 - frac(t, T_("inhibit")))^2 & "if" T_("inhibit") > 0 "and" t <= T_("inhibit"),
  (frac(t - T_("inhibit"), T_("enforce") - T_("inhibit")))^2 & "if" T_("inhibit") < t < T_("enforce"),
  1 & "if" t >= T_("enforce")
) $

=== Mathematical Aggregation

==== 1. Emergency Storm Override

Severe weather (rain, storm; $n_("weather") = -1$) poses an immediate risk of property damage. If detected while windows are open ($"isVentilating" = "true"$), it short-circuits immediately:
$ V = -1.0 $

When windows are closed ($"isVentilating" = "false"$), $n_("weather") = -1$ participates in the normal additive inhibitor sum instead of short-circuiting.

==== 2. Independent Risk Combination for Positive Pressures

Drivers to ventilate are compound risks: if any single indicator reaches critical levels ($s_i -> 1.0$), the necessity should be high regardless of other conditions. When multiple moderate conditions coexist, urgency should elevate smoothly without hard clipping.

The raw positive pressure $P_("raw")$ is computed using the independent compound probability formula over all non-null sub-sensors with $s_i >= 0$:

$ P_("raw") = 1 - product_(s_i >= 0) (1 - s_i) $

*Key properties:*
- A single severe factor ($s_1 = 0.75$) yields $P_("raw") = 0.75$.
- Two moderate factors ($s_1 = 0.5, s_2 = 0.5$) compound to $P_("raw") = 1 - (0.5 times 0.5) = 0.75$.
- Asymptotic behavior guarantees $P_("raw") in [0, 1]$ without arbitrary clipping.

==== 3. Weather Quality Modifier

When outdoor weather conditions are favorable ($"weatherSensor.isGood()"$), positive pressure is amplified by $m_("weather") = 1.25$:

$ P_("weather") = cases(
  P_("raw") times 1.25 & "if weather is good",
  P_("raw") & "otherwise"
) $

==== 4. Additive Negative Inhibitors & Window-State Clamping

All non-null negative sub-sensors ($s_j < 0$, including $n_("duration")$, $n_("time")$, $n_("AH")$, $n_("air")$, and $n_("weather")$) are summed directly onto $P_("weather")$:

$ V_("raw") = P_("weather") + sum_(s_j < 0) s_j $

Finally, the net score is clamped according to the current window state and rounded to 3 decimal places:
- *Windows closed ($"isVentilating" = "false"$):* Negative inhibitors can suppress positive demand down to neutral (`0`), but a closed room never emits a negative "close window" value:
  $ V = "round"("clamp"(0, V_("raw"), 1), 3) $
- *Windows open ($"isVentilating" = "true"$):* Positive indoor-air drivers delay closure until negative pressures overcome them, but an open room never emits a positive "open window" value:
  $ V = "round"("clamp"(-1, V_("raw"), 0), 3) $

=== Smooth Dynamics: Window Open $->$ Closed Transition

A key requirement is that when a window is opened, the metric does not jump abruptly to negative numbers while air quality is still poor:

1. *Window Opens ($t = 0$):*
   Indoor $"CO"_2$ is high ($p_("CO"_2) approx 0.8$), while elapsed ventilation time is zero ($n_("duration") = 0$).
   $V_("raw") = 0.80 + 0.00 = +0.80$, which clamps under $"isVentilating" = "true"$ to $V = 0.00$ (neutral; suppresses "open window" prompts while keeping closure delayed).

2. *Ventilation in Progress ($t = frac(1, 2) t_("recommended")$):*
   Air exchange reduces $"CO"_2$ ($p_("CO"_2)$ drops to $0.3$), while ventilation duration builds ($n_("duration") = -0.5$).
   $V_("raw") = 0.30 - 0.50 = -0.20$, so $V = -0.20$ (smoothly transitions across neutral toward closure).

3. *Ventilation Complete ($t >= t_("recommended")$):*
   Indoor air is fresh ($p_("CO"_2) approx 0.0$), and recommended duration is reached ($n_("duration") = -1.0$).
   $V_("raw") = 0.00 - 1.00 = -1.00$, so $V = -1.00$ (strongly negative; clear prompt to close window).

4. *Window Closes After Proper Ventilation ($t > 5" min"$):*
   Now $"isVentilating" = "false"$ and $V_("time") = -1.0$. Even though $V_("raw")$ is negative, clamping to $[0, 1]$ yields $V = 0.00$ (neutral; no false "close window" prompt, while recency inhibition suppresses mild positive drivers for $T_("inhibit")$ hours).

=== Announcement Thresholds and Physical Semantics

Voice announcements should fire reliably at defined thresholds with hysteresis timers:

#table(
  columns: (1fr, 1.2fr, 2.8fr),
  [Threshold], [State], [Physical Interpretation & Trigger Condition],
  [$+0.75$], [Urgent Open], [Severe $"CO"_2$ ($> 1400" ppm"$), acute mold risk, or immediate scheduled Stoßlüften.],
  [$+0.50$], [Recommended Open], [Elevated $"CO"_2$ ($> 1000" ppm"$) or multiple mild factors compounding over time.],
  [$[-0.50, +0.50]$], [Neutral Zone], [Conditions satisfactory or routine ventilation currently underway. No announcement needed.],
  [$-0.50$], [Recommended Close], [Target ventilation duration reached; air exchange completed.],
  [$-0.75$ to $-1.0$], [Urgent Close], [Excessive heat loss / prolonged open window, or imminent rain/storm event.]
)

==== Hysteresis and Announcement Timers

To prevent rapid oscillation or repeated announcements:
- *Duration requirement (`for_minutes`):* The necessity score must remain continuously past the threshold for the configured duration before the announcement is triggered.
- *Cooldown / Suppression:* Once triggered, the announcement for that specific level should be suppressed until the metric returns to the neutral zone ($abs(V) < 0.3$) and re-crosses the threshold.

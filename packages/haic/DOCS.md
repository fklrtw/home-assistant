# @fklrtw/haic

Indoor climate monitoring and ventilation necessity recommendation app for Home Assistant.

## Overview

HAIC models sensors, thresholds, building physics, schedules, and triggers per Home Assistant area as a reactive dependency graph. It computes a continuous ventilation necessity metric in `[-1, 1]`, publishes virtual sensors (`haic_*`) back to Home Assistant, and exposes an Ingress web UI for **Insights**, **Settings**, and the **Dependency Graph** inspector.

## Installation

1. Add `https://github.com/fklrtw/home-assistant` as a repository in **Settings → Apps → App Store → ⋮ → Repositories**.
2. Install **@fklrtw/haic**.
3. Configure at least the required sensor entities (`outdoor_temperature_sensor` and `outdoor_relative_humidity_sensor`).
4. Start the app and open **HAIC** in the Home Assistant sidebar.

## Configuration

| Option | Description |
| --- | --- |
| `outdoor_temperature_sensor` | Required outdoor temperature `sensor.*` entity. |
| `outdoor_relative_humidity_sensor` | Required outdoor relative humidity `sensor.*` entity. |
| `weather_sensor` | Optional `weather.*` entity for bad-weather gating. |
| `outdoor_air_quality_index_sensor` | Optional outdoor air quality `sensor.*` entity. |
| `next_alarm_sensor` | Optional `sensor.*` entity for next alarm awareness. |
| `indoor_target_temperature` | Target indoor temperature in °C (default: `19`). |
| `thermal_resistance` | Indoor surface thermal resistance `R_si` in m²K/W (default: `0.13`). |
| `thermal_transmittance` | Default wall/window thermal transmittance `U` in W/(m²K) (default: `2`). |
| `carbon_dioxide_problem_threshold` / `carbon_dioxide_critical_threshold` | CO₂ thresholds in ppm. |
| `relative_humidity_problem_threshold` / `relative_humidity_critical_threshold` | Relative humidity thresholds in %. |
| `minimum_ventilation_duration` | Minimum duration in minutes to count as a ventilation event. |
| `ventilation_recency_inhibition_hours` / `ventilation_enforcement_hours` | Recency inhibition and enforcement intervals in hours. |
| `exclude_rooms` / `rooms_unaffected_by_bad_weather` / `room_overrides` | Per-room inclusion and thermal parameter overrides. |
| `notification_script` / `notification_schedule` / `notification_cooldown` / `announcement_triggers` | Voice announcement integration and rising-edge trigger rules. |
| `api_minimum_queue_delay` | Minimum delay in milliseconds between background Home Assistant API calls. |

Most settings can also be edited live from the HAIC **Settings** page inside Home Assistant Ingress.

## Attribution

The app icon and logo are based on the `air-filter` glyph from [Pictogrammers Material Design Icons](https://pictogrammers.com/library/mdi/), licensed under the Apache License 2.0.

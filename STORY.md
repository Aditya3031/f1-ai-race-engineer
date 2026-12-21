# The story behind this project

## Where the idea came from

I'm a big Formula 1 fan. On TV you hear the race engineer on the radio telling the driver when to pit, which
tyres to use and where they're losing time to the car ahead. Behind that voice is a team of engineers and a
lot of data. I wanted to know how much of that job I could rebuild with machine learning and public data.

F1 is also a great ML playground. There's a huge amount of free data (results, lap times, tyre stints and even
car telemetry), the questions are clear, and every two weeks there's a new race to test my predictions on.

## What I planned to do

I started with one idea, "predict the race winner", and it kept growing:

- **Race forecasts**: win, podium and points probabilities for the whole field.
- **Tyre strategy**: learn how each tyre compound degrades from real laps, then rank pit-stop plans.
- **Lap pace**: predict the next lap time within a stint.
- **Telemetry duels**: compare two drivers corner by corner.
- A real backend and dashboard, so it feels like a product and not a notebook.

## The challenges

**The grid is a brutal baseline.** "Everyone finishes where they started" picks the winner 65% of the time,
because qualifying already captures most of a car's speed. My first regression models couldn't beat it.
They matched the grid on podiums but picked the winner far less often (43–52%).

**Switching to ranking fixed it.** Instead of predicting each driver's finishing position separately, I
used LightGBM LambdaRank to rank the whole field at once, with features measured *relative to that day's
field*. That got the winner right in 74% of the 2026 races, predicted blind before each race.

**Honest evaluation.** To avoid cheating, I retrained the model before every race using only earlier races,
exactly as if it were race morning. It's slower, but it's the only fair way to grade a forecast.

**Probabilities need to mean something.** A "30% win chance" should come true about 30% of the time. I used
Monte Carlo race simulations and tuned the noise level by Brier score so the probabilities are calibrated.

**Data access breaks.** F1's live-timing archive sometimes blocks anonymous access, so I added OpenF1 as a
fallback, plus caching, retries and stored forecasts. If everything upstream is down, the site still shows
the last forecast.

**Keeping training and serving in sync.** I moved the feature code into one place that both the training
scripts and the API use, and the API refuses to load a model whose feature list doesn't match.

## What I learned

- Pick the right baseline. Beating something weak means nothing.
- How you frame the problem (ranking instead of regression) can matter more than the algorithm.
- Negative results are worth writing down. For example, practice-session pace added nothing once qualifying
  was known.
- Building the backend taught me about reliability: caching, fallbacks, rate limits and health checks.

## What still needs work

- **Live in-race predictions** that update lap by lap, like a real pit wall.
- **Safety cars and weather.** They change races completely and are hard to model.
- **Better tyre models** for new compounds and tracks with little history.
- **More seasons of walk-forward testing**, because one season (23 races) is a small sample.
- **Faster first load** for a new race, which currently has to download its lap data.

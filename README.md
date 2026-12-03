# PLE engineering-agent evaluation

This static GitHub Pages site reports a single recorded run for each of three agent harnesses on all 29 benchmark development tasks.

- Open `index.html` for the overview.
- `results.html` and `results.csv` show scores, elapsed time, and model-reported usage. Complete-case charts use the same 23 tasks for both cost metrics.
- `diagnosis.html` contains the 87-run failure inventory, per-task findings and recurring patterns. The researcher-written observations are also available in `failure-register.csv`.
- `traces.html` displays public timelines with tool categories, recorded result status, and researcher-written summaries. Each run loads separately.

The original task packages, grader inputs, deliverables, prompts, and raw logs stay with the local evaluation. For benchmark access and scoring, see the [official PLE runner](https://github.com/google-research/ple) and [dataset page](https://huggingface.co/datasets/google/physical-engineerings-last-exam).

The site uses static HTML and JavaScript. To preview it, open `index.html` or run `python3 -m http.server 8000` in the repository.

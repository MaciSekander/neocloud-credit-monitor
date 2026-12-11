# Neocloud Credit and Compute Monitor

A research dashboard on how AI compute is financed, and why lenders may be underwriting the wrong cash flow.

**Live site:** https://macisekander.github.io/neocloud-credit-monitor/

## The thesis in brief

- **Lenders credit the contract, not the compute.** Neocloud debt reaches investment grade only behind an investment-grade customer's take-or-pay contract or an NVIDIA or hyperscaler backstop. The GPUs themselves get almost no credit.
- **Old silicon is priced by scarcity.** H100 rents are rising even though frontier chips serve an order of magnitude more tokens per dollar. A token costs about 5× more to serve on an H100 than on a B200, and buyers still pay it.
- **Supply is coming.** Tens of gigawatts of new datacenter capacity land in 2027, filled with Blackwell and Rubin. As it arrives, rents on older chips should converge toward what their tokens are worth.
- **Demand keeps compounding.** Token volume is growing faster than efficiency, across both open-weight and closed models, driven by agents and vertically integrated AI workflows.
- **Selling tokens is worth far more than renting hours.** A GB300 selling inference earns many times its contract rent, even after heavy haircuts.

## What's on the page

1. Token demand (OpenRouter weekly volume and Google disclosures)
2. Open vs closed model token volume
3. Tokens per dollar of ownership cost by chip (SemiAnalysis InferenceX)
4. Token revenue per GPU-hour vs contract rent
5. GPU-hour rent history
6. The scarcity premium: H100 vs B200 cost per token
7. Gigawatts coming online, and an interactive supply-vs-demand scenario tool
8. A DSCR stress test showing where GPU loans break
9. The Compute Economics Rating for five neoclouds, with full methodology

## Data

Every chart is drawn from the CSV files in [`data/`](data/). Sources include SemiAnalysis InferenceX, OpenRouter rankings, the Interconnects open-model dashboard, Google earnings and I/O disclosures, Lambda and RunPod pricing pages via the Wayback Machine, Silicon Data, company filings and financing releases, and published capacity estimates from SemiAnalysis, Morgan Stanley, Altimeter and Structure Research. Some inputs are estimates; they are labelled in the files.

## Running locally

It is a static site with no build step:

```
python3 -m http.server
```

then open http://localhost:8000.

Research, not investment advice.

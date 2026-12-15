"""CER v2, sourced edition. Every number here is a disclosed figure or a published benchmark, with its source.
Nothing is estimated. Where a figure is not public, the model reports a break-even instead of assuming one."""

# ---------------- market benchmarks ----------------
# Silicon Data rental indices, read 24 Oct 2026 (as reported by FourWeekMBA), $/GPU-hour, realized neocloud prices
SD_RENT = {'H100': 2.88, 'H200': 3.48, 'B200': 6.45, 'B300': 7.53}
SD_SRC = 'https://fourweekmba.com/ai-nvidia-h100-rent-hits-2-88-an-hour-up-44-since-december/'

# SemiAnalysis total cost of ownership per GPU-hour (InferenceX), via the monitor's serving_economics.csv
TCO = {'H200': 1.22, 'B200': 1.73, 'B300': 2.26, 'GB300': 2.31}

# InferenceX output tokens/s per GPU at 50 tok/s per user (monitor data), used for cost-per-token parity
TPUT = {
    ('Llama-3.3-70B', 'H100'): 163.33, ('Llama-3.3-70B', 'B200'): 484.62,
    ('GLM-5.2', 'B200'): 19950.3, ('GLM-5.2', 'B300'): 42046.7, ('GLM-5.2', 'GB300'): 66397.7,
    ('Muse-Spark-Open', 'H200'): 21560.1, ('Muse-Spark-Open', 'B300'): 56076.5,
}
# Parity vs B300 on each chip's best-use model with a shared run:
PARITY_VS_B300 = {
    'B300': 1.0,
    'B200': TPUT[('GLM-5.2', 'B200')] / TPUT[('GLM-5.2', 'B300')],
    'H200': TPUT[('Muse-Spark-Open', 'H200')] / TPUT[('Muse-Spark-Open', 'B300')],
    'H100': TPUT[('Llama-3.3-70B', 'H100')] / TPUT[('Llama-3.3-70B', 'B200')] * TPUT[('GLM-5.2', 'B200')] / TPUT[('GLM-5.2', 'B300')],
}

# Token revenue per GPU-hour selling DeepSeek V4 Pro at OpenRouter's cheapest listed price, 50% of benchmark peak (monitor)
TOKEN_REV_HR = {'H200': 5.25, 'B200': 41.28, 'GB300': 125.08}

# Rent decay rates (lambda per year) from the project's own sourced findings (credit_benchmarks.csv)
DECAY = {'gradual (B200 DCF, Silicon Data)': 0.27, 'fast (H100 rents 2023-25)': 0.43, 'severe (used-H100 resale prices)': 0.61}

# Five-year GB300 contract benchmark, SemiAnalysis ($4.50-4.60)
CONTRACT_GB300 = 4.55
COVENANT = 1.15   # CoreWeave DDTL 4.0 DSCR covenant (disclosed)

# S&P long-term weighted-average one-year global corporate default rates (%), by rating category
SP_DEFAULT = {'AAA': 0.0, 'AA': 0.0, 'A': 0.0, 'BBB': 0.1, 'BB': 0.6, 'B': 3.2, 'CCC': 26.1}
SP_SRC = 'https://www.spglobal.com/ratings/en/research/articles/220921-default-transition-and-recovery-quarterly-default-update-q2-2022-defaults-and-spreads-up-issuance-dramat-12499964'
BUYER_RATING = {'Meta': ('AA-', 'S&P, affirmed Oct 30 2026, outlook negative'),
                'Microsoft': ('AAA', 'S&P / Moody\'s Aaa, Oct 2026 note pricing'),
                'Anthropic': ('BB+', 'KBRA, June 2026')}

# ---------------- facilities with public contract value, debt and rate ----------------
FACILITIES = [
    {'name': 'CoreWeave DDTL 4.0', 'buyer': 'Meta', 'debt_bn': 8.5, 'rate': 0.059, 'tenor': 6,
     'contract_bn': 19.0, 'contract_years': 6, 'prepay_bn': 0.0, 'cost_ratio': 0.323, 'agency': 'A3 / A (low) / A-sf',
     'src': 'CoreWeave release Mar 31 2026 ($8.5B, ~5.9% fixed, matures Mar 2032, ~$19B Meta take-or-pay); cost of revenue 32.3% of Q3 2026 revenue (10-Q)'},
    {'name': 'IREN GPU financing (Microsoft)', 'buyer': 'Microsoft', 'debt_bn': 3.6, 'rate': 0.06, 'tenor': 5,
     'contract_bn': 9.7, 'contract_years': 5, 'prepay_bn': 1.94, 'cost_ratio': 0.15, 'agency': 'Not public',
     'src': 'IREN Q2 FY26 ($3.6B GPU financing, rate <6%); $9.7B 5-yr Microsoft contract with 20% prepayment; 85% EBITDA margin guided on the contract. Tenor set equal to the contract term.'},
]
NOT_RATABLE = [
    ('CoreWeave DDTL (Dec 2026, $4.3B, SOFR+300)', 'share of the ~$21B Meta commitment behind this loan not disclosed'),
    ('CoreWeave DDTL 5.0 ($3.1B, SOFR+450)', 'contract value and customers not disclosed'),
    ('CoreWeave DDTL 5.5 ($2.6B, SOFR+550)', 'contract value not disclosed'),
    ('Lambda Term Loan B ($926M, SOFR+300)', 'contract value and split between Microsoft and Anthropic not disclosed'),
    ('Nscale Ward County ($1.83B, SOFR+237.5)', 'share of the $43.8B Microsoft commitment behind this site not disclosed'),
    ('Nscale Madison County ($1.2B, SOFR+237.5)', 'customer and contract value not disclosed'),
]

# ---------------- operators: disclosed figures only ----------------
# DQ4 = inference/platform revenue: scored only where disclosed (Nebius); others score 1.
# DQ1 = IG share of backlog; '>=' marks a lower bound from named contracts, '<=' an upper bound.
OPERATORS = {
    'CoreWeave': {'UE1': 0.62, 'UE2': 0.06, 'DQ1': ('>=', 0.26), 'DQ2': 0.30, 'DQ3': 3, 'DQ4': 1, 'EX1': 1.7 / 4.6,
                  'coverage': 2256 / 846, 'debt': 46.9, 'ebitda_ann': 2.256 * 4, 'due_24m': 2.43 + 10.97, 'liquidity': 9.84,
                  'marginal': 0.152,
                  'notes': 'IG share >= Meta ~$35B / $132.5B backlog; largest customer 30% of Q3 revenue (10-Q); 1.7 GW active / 4.6 GW contracted; $13.4B due rest-2026+2027 vs $9.84B liquidity; 2032 bonds 15.2% (Bloomberg)'},
    'Nebius':    {'UE1': 0.532, 'UE2': 0.05, 'DQ1': ('>=', (17.4 + 12.0) / 38.7), 'DQ2': 0.33, 'DQ3': 4, 'DQ4': 4, 'EX1': 0.225,
                  'coverage': (831.5 - 325) / 295.3, 'debt': 14.2, 'ebitda_ann': (831.5 - 325) / 0.75 / 1000, 'due_24m': None, 'liquidity': 7.4,
                  'marginal': 0.052,
                  'notes': 'IG share >= Microsoft $17.4B + Meta $12B dedicated / $38.7B RPO; largest customer 33% of Q3 revenue; EBITDA ex $325M one-off; convertibles mature 2029+; 5.2% GAAP rate on convertibles understates cost (dilution)'},
    'IREN':      {'UE1': 0.29, 'UE2': -0.1, 'DQ1': ('=', 0.67), 'DQ2': 0.48, 'DQ3': 5, 'DQ4': 1, 'EX1': 0.25,
                  'coverage': 66 / 56, 'debt': 9.9, 'ebitda_ann': 0.066 * 4, 'due_24m': 0.723 + 1.059, 'liquidity': 3.52,
                  'marginal': 0.0999,
                  'notes': 'two-thirds of $20.3B backlog IG; Microsoft $9.7B of $20.3B; $1.78B principal due by FY28 vs $3.52B cash; non-IG GPU financing "priced in the single digits" (scored at the 9.99% ceiling)'},
    'Lambda':    {'UE1': None, 'UE2': None, 'DQ1': ('<=', 0.30), 'DQ2': 0.70, 'DQ3': 1, 'DQ4': 1, 'EX1': 0.0,
                  'coverage': None, 'debt': None, 'ebitda_ann': None, 'due_24m': None, 'liquidity': None, 'marginal': None,
                  'notes': 'Private: margins, debt and interest undisclosed (score 1). Anthropic (BB+) ~70% of backlog with a termination right; missed lease deadline'},
    'Nscale':    {'UE1': -0.35, 'UE2': -7.0, 'DQ1': ('=', 43.8 / 103.4), 'DQ2': 0.43, 'DQ3': 1, 'DQ4': 1, 'EX1': 50 / 461,
                  'coverage': 0.0, 'debt': None, 'ebitda_ann': None, 'due_24m': None, 'liquidity': None, 'marginal': None,
                  'notes': 'Cost of revenue above revenue; Microsoft $43.8B of $103.4B; 50k of 461k contracted GPUs active; no financing for ~$30B Monarch'},
}

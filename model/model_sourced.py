"""CER v2 on sourced inputs only. Run: python3 model_sourced.py"""
import math, csv, os
from sourced_inputs import *

OUT = os.path.join(os.path.dirname(__file__), 'out'); os.makedirs(OUT, exist_ok=True)
YEARS = 5  # appraisal horizon = the five-year contract benchmark

def write(name, rows):
    with open(os.path.join(OUT, name), 'w', newline='') as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)

# ---------------- Layer A: the asset ----------------
def pv(flows, r=0.0):
    return sum(f / (1 + r) ** (i + 0.5) for i, f in enumerate(flows))

def breakeven_decay(rent, cost):
    """Largest yearly decay at which 5 years of rent still equals 5 years of full ownership cost (undiscounted)."""
    if rent * YEARS < cost * YEARS: return None
    lo, hi = 0.0, 5.0
    for _ in range(80):
        mid = (lo + hi) / 2
        tot = sum(rent * math.exp(-mid * (t + 0.5)) for t in range(YEARS))
        lo, hi = (mid, hi) if tot >= cost * YEARS else (lo, mid)
    return lo

asset = []
for chip in ['H100', 'H200', 'B200', 'B300']:
    fair = SD_RENT['B300'] * PARITY_VS_B300[chip]
    row = {'chip': chip, 'market_rent': SD_RENT[chip], 'parity_vs_B300': round(PARITY_VS_B300[chip], 3),
           'fair_rent': round(fair, 2), 'scarcity_premium_x': round(SD_RENT[chip] / fair, 2), 'tco_hr': TCO.get(chip)}
    if chip in TCO:
        be = breakeven_decay(SD_RENT[chip], TCO[chip])
        row['rent_to_tco'] = round(SD_RENT[chip] / TCO[chip], 2)
        row['breakeven_decay_lambda'] = None if be is None else round(be, 2)
        row['breakeven_decline_pct_yr'] = None if be is None else round((1 - math.exp(-be)) * 100)
    else:
        row['rent_to_tco'] = row['breakeven_decay_lambda'] = row['breakeven_decline_pct_yr'] = None
    tk = TOKEN_REV_HR.get(chip if chip != 'B300' else None)
    row['token_capture_to_cover_tco'] = None if not tk or chip not in TCO else f"{TCO[chip] / tk * 100:.1f}%"
    asset.append(row)
asset.append({'chip': 'GB300', 'market_rent': None, 'parity_vs_B300': None, 'fair_rent': None, 'scarcity_premium_x': None,
              'tco_hr': TCO['GB300'], 'rent_to_tco': round(CONTRACT_GB300 / TCO['GB300'], 2), 'breakeven_decay_lambda': None,
              'breakeven_decline_pct_yr': None, 'token_capture_to_cover_tco': f"{TCO['GB300'] / TOKEN_REV_HR['GB300'] * 100:.1f}%"})
write('sourced_asset_layer.csv', asset)

# ---------------- Layer B: facilities ----------------
def annuity(p, r, n): return p * r / (1 - (1 + r) ** -n)
RANK = ['AAA', 'AA+', 'AA', 'AA-', 'A+', 'A', 'A-', 'BBB+', 'BBB', 'BBB-', 'BB+', 'BB', 'BB-', 'B+', 'B', 'B-', 'CCC']

fac = []
for f in FACILITIES:
    ds = annuity(f['debt_bn'], f['rate'], f['tenor'])
    gross_yr = f['contract_bn'] / f['contract_years']                    # contract revenue per year
    cash_yr = (f['contract_bn'] - f['prepay_bn']) / f['contract_years']  # cash still to come after prepayment
    opex_yr = f['cost_ratio'] * gross_yr
    dscr_contract = (cash_yr - opex_yr) / ds
    # asset alone: buyer gone, hours re-rented at today's market rate (B300 index vs the $4.55 contract benchmark), decaying
    uplift = SD_RENT['B300'] / CONTRACT_GB300
    asset_min = {}
    for label, lam in [('flat', 0.0)] + list(DECAY.items()):
        mins = min((gross_yr * uplift * math.exp(-lam * (t + 0.5)) - opex_yr) / ds for t in range(f['tenor']))
        asset_min[label] = round(mins, 2)
    passes = [k for k, v in asset_min.items() if v >= COVENANT]
    asset_grade = ('AA' if 'severe (used-H100 resale prices)' in passes else 'A' if 'fast (H100 rents 2023-25)' in passes
                   else 'BBB' if 'gradual (B200 DCF, Silicon Data)' in passes else 'BB' if 'flat' in passes else 'B')
    buyer_rating = BUYER_RATING[f['buyer']][0]
    contract_grade = buyer_rating if dscr_contract >= COVENANT else 'CCC'
    grade = min([contract_grade, asset_grade], key=lambda g: RANK.index(g) if g in RANK else 99)
    # token capture needed each year to replace the buyer (debt service + operating cost) from token sales
    need_hr = (ds + opex_yr) / gross_yr * CONTRACT_GB300
    cap = {label: f"{max(need_hr / (TOKEN_REV_HR['GB300'] * math.exp(-lam * (t + 0.5))) for t in range(f['tenor'])) * 100:.0f}%"
           for label, lam in DECAY.items()}
    fac.append({'facility': f['name'], 'buyer': f'{f["buyer"]} ({buyer_rating})', 'agency_rating': f['agency'],
                'debt_service_bn_yr': round(ds, 3), 'contract_dscr': round(dscr_contract, 2),
                **{f'asset_alone_min_dscr_{k.split(" ")[0]}': v for k, v in asset_min.items()},
                'token_capture_needed_worst_year_fast': cap['fast (H100 rents 2023-25)'],
                'token_capture_needed_worst_year_severe': cap['severe (used-H100 resale prices)'],
                'grade_v2': 'CE-' + grade.rstrip('+-') if grade != 'CCC' else 'CE-CCC', 'source': f['src']})
write('sourced_facility_ratings.csv', fac)

# ---------------- Layer C: operators ----------------
def band(v, cuts, higher_better=True):
    if v is None: return 1
    for s, c in zip((5, 4, 3, 2), cuts):
        if (v >= c if higher_better else v <= c): return s
    return 1

def dq1_score(x):
    kind, v = x
    return band(v, (0.85, 0.65, 0.45, 0.25))  # a lower bound scores as the bound; an upper bound scores as the bound

W = {'UE': 0.20, 'DQ': 0.20, 'EX': 0.10, 'CC': 0.15, 'BS': 0.35}
GRADES = [('CE-AA', 4.25), ('CE-A', 3.75), ('CE-BBB', 3.25), ('CE-BB', 2.75), ('CE-B', 2.25)]
ops = []
for name, o in OPERATORS.items():
    ue = (band(o['UE1'], (0.60, 0.50, 0.40, 0.25)) + band(o['UE2'], (0.25, 0.15, 0.08, 0.0))) / 2
    dq = (dq1_score(o['DQ1']) * 0.10 + band(o['DQ2'], (0.20, 0.35, 0.50, 0.70), False) * 0.10 + o['DQ3'] * 0.05 + o['DQ4'] * 0.05) / 0.30
    ex = band(o['EX1'], (0.60, 0.45, 0.30, 0.15))
    cc = band(o['marginal'], (0.06, 0.08, 0.10, 0.13), False) if o['marginal'] is not None else 1
    cov = band(o['coverage'], (6, 4, 2.5, 1.5))
    lev = band(None if o['debt'] is None or not o['ebitda_ann'] else o['debt'] / o['ebitda_ann'], (3, 5, 7, 10), False)
    mat = 5 if o['due_24m'] is None and o['liquidity'] else band(None if o['due_24m'] is None or not o['liquidity'] else o['due_24m'] / o['liquidity'], (0.25, 0.5, 0.75, 1.0), False)
    bs = (cov + lev + mat) / 3
    total = round(ue * W['UE'] + dq * W['DQ'] + ex * W['EX'] + cc * W['CC'] + bs * W['BS'], 2)
    grade = next((g for g, c in GRADES if total >= c), 'CE-CCC')
    ops.append({'operator': name, 'unit_economics': round(ue, 2), 'customers': round(dq, 2), 'execution': ex,
                'cost_of_next_dollar': cc, 'coverage': cov, 'leverage': lev, 'maturities': mat, 'balance_sheet': round(bs, 2),
                'score': total, 'grade': grade, 'notes': o['notes']})
write('sourced_operator_ratings.csv', ops)

if __name__ == '__main__':
    import pandas as pd
    pd.set_option('display.width', 260); pd.set_option('display.max_colwidth', 30)
    print(pd.DataFrame(asset).to_string(index=False)); print()
    print(pd.DataFrame(fac).drop(columns=['source']).to_string(index=False)); print()
    print(pd.DataFrame(ops).drop(columns=['notes']).to_string(index=False))

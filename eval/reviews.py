# First review round, from the data team's marked-up sheet (reviewer NW), 18 Nov.
# resolution: what changed in the key afterwards. recheck: reviewer should look again.
REVIEWS = {
"CSP-EN-301-R1": ("Y","NW","ISO class 0-1 applies only to the ISO route; ASTM acceptance class is defined separately by the customer; key should not infer an ASTM equivalent rating.","No change.",False),
"CSP-EN-301-R2": ("N","NW","Gloss 'after cycling' uses the Section 3 thermal-cycle protocol. Add the 2 h dwell at each temperature and the 30 min recovery as shared conditions that reference Section 3.","Added three facts (low dwell, high dwell, recovery), marked shared from Section 3. Flag text corrected.",True),
"CSP-EN-301-R3": ("Y","NW","PDF does not say colour difference is measured after thermal cycling; key correctly leaves timing unspecified. Do not infer it from the adjacent gloss requirement.","No change. (Earlier flag assumed after cycling; the key itself has no timing fact.)",False),
"CSP-EN-301-R4": ("Y","NW","Thickness limit and preparation conditions are in Section 2; the method is only in the page-2 bank note. Curing and conditioning are shared specimen-preparation conditions.","No change. Reviewer's remark about the method reference and 'answer leakage' is unclear; to clarify with reviewer.",False),
"CSP-EN-302-R1": ("Y","NW","720 h stated; chamber temperature and salt concentration are not given ('agreed operating set points'). Key correctly avoids inventing values.","No change.",False),
"CSP-EN-302-R3": ("Y","NW","145 um is a reporting threshold, correctly typed rec. The 160-210 um range is a 'target' film build, so it should not read as a strict acceptance boundary.","Changed kind of total_film_build_target from crit to prep.",False),
"CSP-EN-303-R2": ("N","NW","Keep R1 and R2 separate. R2 is missing recovery temperature (23 +/- 2 C) and the duty to record t0, ts, tr and each calculated percent.","Added both facts. R1 and R2 stay separate.",True),
"CSP-EN-304-R1": ("N","NW","Accept both methods with no primary. F03 is wrong: Section 2 has three impact bars from each of three brackets, nine per furnace charge. Keep per-bracket mean >=42 J and individual bar >=30 J.","Replaced F03 with bars per bracket (3), brackets per charge (3) and bars reported per charge (9). Pages now 1 and 2.",True),
"CSP-EN-305-R1": ("Y","NW","Section 3 does not say whether the rub test uses washed or unwashed specimens; removing the wash condition is right; do not infer it.","No change.",False),
"CSP-EN-309-R1": ("Y","NW","Pb, Cd, Cr limits are purchaser pilot limits, not regulatory thresholds; key captures them correctly.","No change.",False),
}

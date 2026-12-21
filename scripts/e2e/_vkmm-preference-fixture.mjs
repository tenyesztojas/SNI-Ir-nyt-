/**
 * Szintetikus tesztfelhasználói preferencia egy VKMM-aldimenzióra – a TÉNYLEGES aldimenzió-definícióból
 * (comparison_type, ordinal_min/max, kategóriák, gyakorisági opciók), a validate_career_profile_dimension_type()
 * trigger szabályai szerint. A triggert nem kerüli meg; ismeretlen összehasonlítási típusra hibát dob (nincs csendes kihagyás).
 * Gyökérok (acf415d, Windows): a korábbi fixture az értéktípus (value_type) alapján töltött; az ordinális, de
 * RANGE_PREFERENCE típusú aldimenziókhoz (pl. autonomy_decision) mind a 4 min/max mező kötelező → P0001.
 */
export function preferenceColumns(sub) {
  const lo = sub.ordinal_min ?? 1, hi = sub.ordinal_max ?? 5, c = v => Math.max(lo, Math.min(hi, v))
  switch (sub.comparison_type) {
    case 'HIGHER_IS_MORE_DEMANDING':   // csak max; min tilos
      return { preferred_max_value: c(lo + 1), acceptable_max_value: c(lo + 2) }
    case 'RANGE_PREFERENCE':           // mind a 4 mező; preferred ⊆ acceptable
      return { acceptable_min_value: lo, preferred_min_value: c(lo + 1), preferred_max_value: c(lo + 2), acceptable_max_value: c(lo + 3) }
    case 'SET_MEMBERSHIP': {           // preferred ⊆ acceptable, a definíció kategóriáiból
      const keys = Object.keys(sub.categorical_labels ?? {})
      if (!keys.length) throw new Error(`${sub.code}: SET_MEMBERSHIP kategóriák nélkül`)
      return { preferred_categories_json: JSON.stringify([keys[0]]), acceptable_categories_json: JSON.stringify(keys.slice(0, 2)) }
    }
    case 'BOOLEAN_PREFERENCE':         // acceptable kötelező; preferred benne van
      return { preferred_boolean: false, acceptable_boolean_json: JSON.stringify([false]) }
    case 'FREQUENCY_RANGE': {          // a definíció opcióiból, növekvő sorrendben
      const o = sub.frequency_options ?? []
      if (o.length < 2) throw new Error(`${sub.code}: FREQUENCY_RANGE opciók nélkül`)
      return { preferred_min_frequency: o[0], preferred_max_frequency: o[1], acceptable_min_frequency: o[0], acceptable_max_frequency: o[Math.min(2, o.length - 1)] }
    }
    default: throw new Error(`${sub.code}: ismeretlen összehasonlítási típus: ${sub.comparison_type}`)
  }
}

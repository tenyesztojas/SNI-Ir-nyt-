/**
 * Védett Karrier – közös piktogram-megfeleltetés (meglévő lucide-react ikonkészlet).
 * Az ikon mindig a szöveg MELLETT áll, dekoratív (aria-hidden), soha nem helyettesíti a feliratot.
 */
import {
  Volume2, Lightbulb, MessageCircle, Users, ListChecks, Shuffle, Clock, Gauge, LifeBuoy, Dumbbell, MapPin,
  Coffee, CalendarCheck, Wrench, Heart, type LucideIcon,
} from 'lucide-react'

const BY_DIMENSION: Record<string, LucideIcon> = {
  env: Lightbulb, comm: MessageCircle, social: Users, task_struct: ListChecks, task_dyn: Shuffle,
  time: Clock, autonomy: Gauge, support: LifeBuoy, physical: Dumbbell, location: MapPin,
}
const BY_SUB: Record<string, LucideIcon> = {
  env_noise: Volume2, env_light: Lightbulb, autonomy_pace: Gauge, time_break_predictability: Coffee,
  time_schedule_variability: CalendarCheck, time_schedule_type: CalendarCheck,
}
const BY_KEY: Record<string, LucideIcon> = { skills: Wrench, interest: Heart }

/** code: VKMM aldimenzió- vagy dimenziókód, illetve 'skills' / 'interest'. Ismeretlen kódnál nem jelenít meg semmit. */
export default function VkmmIcon({ code, size = 16, className = 'inline-block align-text-bottom text-gray-400' }: { code: string; size?: number; className?: string }) {
  const Icon = BY_SUB[code] ?? BY_KEY[code] ?? BY_DIMENSION[code] ?? BY_DIMENSION[code.split('_')[0]] ?? (code.startsWith('task_') ? BY_DIMENSION[code.split('_').slice(0, 2).join('_')] : undefined)
  if (!Icon) return null
  return <Icon size={size} className={className} aria-hidden="true" focusable="false" />
}

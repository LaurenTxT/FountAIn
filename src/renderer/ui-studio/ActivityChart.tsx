import { Area, AreaChart, ResponsiveContainer, Tooltip } from 'recharts';

export interface ActivityPoint {
  label: string;
  value: number;
}

/**
 * Recharts + shadcn/ui inspired ultra-compact obsidian activity sparkline
 * for the right workbench overview.
 */
export function ActivityChart({
  data,
  color = '#6d7cff',
  title = '活跃趋势',
  compact = false,
}: {
  data: ActivityPoint[];
  color?: string;
  title?: string;
  compact?: boolean;
}) {
  if (!data.length) return null;
  const gradId = `ui-chart-${color.replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <div className={`ui-activity-chart ${compact ? 'is-compact' : ''}`} aria-label={title || '活跃趋势'}>
      {title && (
        <div className="ui-activity-chart-head">
          <span>{title}</span>
          <strong>{data.reduce((s, d) => s + d.value, 0)}</strong>
        </div>
      )}
      <div className="ui-activity-chart-body">
        <ResponsiveContainer width="100%" height={compact ? 56 : 42}>
          <AreaChart data={data} margin={{ top: 6, right: 4, bottom: 2, left: 4 }}>
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.42} />
                <stop offset="100%" stopColor={color} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <Tooltip
              contentStyle={{
                background: 'rgba(13, 15, 22, 0.96)',
                border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: 8,
                fontSize: 11,
                padding: '4px 8px',
                color: '#f3f5fa',
              }}
              labelStyle={{ color: '#9aa4ba' }}
            />
            <Area
              type="monotone"
              dataKey="value"
              stroke={color}
              strokeWidth={1.8}
              fill={`url(#${gradId})`}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

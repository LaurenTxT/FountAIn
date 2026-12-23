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
}: {
  data: ActivityPoint[];
  color?: string;
  title?: string;
}) {
  if (!data.length) return null;
  const gradId = `ui-chart-${color.replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <div className="ui-activity-chart" aria-label={title}>
      <div className="ui-activity-chart-head">
        <span>{title}</span>
        <strong>{data.reduce((s, d) => s + d.value, 0)}</strong>
      </div>
      <div className="ui-activity-chart-body">
        <ResponsiveContainer width="100%" height={42}>
          <AreaChart data={data} margin={{ top: 4, right: 2, bottom: 0, left: 2 }}>
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.45} />
                <stop offset="100%" stopColor={color} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <Tooltip
              contentStyle={{
                background: 'rgba(15, 17, 24, 0.94)',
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

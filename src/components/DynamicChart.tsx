import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { formatCurrencyCompact } from '../lib/dataEngine';
import type { ChartDatum, ChartKind } from '../types';

const SERIES_COLORS = ['#6366F1', '#06B6D4', '#16A34A', '#F59E0B', '#818CF8', '#22D3EE'];

interface DynamicChartProps {
  type: ChartKind;
  data: ChartDatum[];
  height?: number;
  valuePrefix?: string;
  valueSuffix?: string;
  donutCenterLabel?: string;
  donutCenterValue?: string;
  showArea?: boolean;
  lineColor?: string;
  barPalette?: string[];
  xLabel?: string;
  yLabel?: string;
  tooltipLabel?: string;
}

function formatTick(val: number, prefix?: string, suffix?: string): string {
  if (suffix === '%') return `${val}%`;
  if (prefix === '$') return formatCurrencyCompact(val);
  if (Math.abs(val) >= 1000) return `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k`;
  return `${prefix ?? ''}${val.toLocaleString()}${suffix ?? ''}`;
}

function formatTooltipValue(val: number, prefix?: string, suffix?: string): string {
  if (suffix === '%') return `${val.toFixed(1)}%`;
  if (prefix === '$') return `$${Math.round(val).toLocaleString()}`;
  return `${prefix ?? ''}${val.toLocaleString()}${suffix ?? ''}`;
}

function truncateAxisLabel(label: string, maxChars: number): string {
  const clean = String(label ?? '');
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1).trimEnd()}…`;
}

const tooltipStyle = {
  backgroundColor: 'var(--dp-surface)',
  borderColor: 'var(--dp-border)',
  borderRadius: '8px',
  color: 'var(--dp-on-surface)',
  fontSize: '12px',
  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.22)',
};

export function DynamicChart({
  type,
  data,
  height = 224,
  valuePrefix = '',
  valueSuffix = '',
  donutCenterLabel = 'Total',
  donutCenterValue,
  showArea = true,
  lineColor = '#6366F1',
  barPalette,
  xLabel = 'X',
  yLabel = 'Y',
  tooltipLabel,
}: DynamicChartProps) {
  const palette = barPalette ?? SERIES_COLORS;
  const resolvedTooltipName = tooltipLabel || (yLabel !== 'Y' ? yLabel : 'Value');
  const total = data.reduce((sum, item) => sum + (Number.isFinite(item.value) ? item.value : 0), 0);

  if (data.length === 0) {
    return (
      <div
        className="w-full flex items-center justify-center text-sm text-on-surface-muted border border-dashed border-border rounded-lg"
        style={{ height }}
      >
        No data available for this visualization.
      </div>
    );
  }

  if (type === 'donut') {
    const centerDisplay =
      donutCenterValue ??
      (valuePrefix === '$' ? formatCurrencyCompact(total) : formatTick(total, valuePrefix, valueSuffix));

    return (
      <div className="flex flex-col sm:flex-row items-center justify-center gap-6 w-full" style={{ minHeight: height }}>
        <div className="relative shrink-0" style={{ width: 184, height: 184 }}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                dataKey="value"
                nameKey="name"
                innerRadius={56}
                outerRadius={80}
                paddingAngle={2}
                stroke="none"
              >
                {data.map((entry, idx) => (
                  <Cell key={`${entry.name}-${idx}`} fill={palette[idx % palette.length]} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={tooltipStyle}
                itemStyle={{ color: 'var(--dp-on-surface)' }}
                formatter={(val) => [formatTooltipValue(Number(val ?? 0), valuePrefix, valueSuffix), 'Value']}
              />
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="text-base font-bold text-on-surface tabular-nums">{centerDisplay}</span>
            <span className="text-[11px] text-on-surface-muted">{donutCenterLabel}</span>
          </div>
        </div>
        <ul className="flex flex-col gap-2.5 w-full sm:w-auto sm:min-w-[160px]">
          {data.map((item, idx) => {
            const pct = total > 0 ? Math.round((item.value / total) * 100) : 0;
            return (
              <li key={`${item.name}-${idx}`} className="flex items-center justify-between gap-6">
                <span className="flex items-center gap-2 text-sm text-on-surface min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: palette[idx % palette.length] }}
                  />
                  <span className="truncate">{item.name}</span>
                </span>
                <span className="font-mono text-xs text-on-surface-muted tabular-nums shrink-0">{pct}%</span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  if (type === 'horizontal-bar') {
    const hasNegative = data.some((d) => d.value < 0);
    const maxLabelLen = data.reduce((max, d) => Math.max(max, String(d.name ?? '').length), 0);
    const yAxisWidth = Math.min(200, Math.max(108, Math.round(maxLabelLen * 6.8) + 16));
    const effectiveHeight = Math.max(height, data.length * 36 + 44);
    const barRadius: [number, number, number, number] = hasNegative ? [3, 3, 3, 3] : [0, 4, 4, 0];

    return (
      <div className="w-full" style={{ height: effectiveHeight }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} layout="vertical" margin={{ top: 6, right: 28, left: 8, bottom: 8 }}>
            <CartesianGrid horizontal={false} stroke="var(--dp-grid-line)" strokeDasharray="3 3" />
            <XAxis
              type="number"
              tick={{ fill: 'var(--dp-axis-text)', fontSize: 11 }}
              axisLine={{ stroke: 'var(--dp-grid-line)' }}
              tickLine={false}
              tickFormatter={(v) => formatTick(Number(v), valuePrefix, valueSuffix)}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={yAxisWidth}
              interval={0}
              tick={{ fill: 'var(--dp-axis-text)', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => truncateAxisLabel(String(v), 28)}
            />
            {hasNegative && <ReferenceLine x={0} stroke="var(--dp-border)" strokeWidth={1.5} />}
            <Tooltip
              cursor={{ fill: 'var(--dp-surface-secondary)', opacity: 0.45 }}
              contentStyle={tooltipStyle}
              itemStyle={{ color: 'var(--dp-on-surface)' }}
              labelFormatter={(label) => String(label ?? '')}
              formatter={(val) => [formatTooltipValue(Number(val ?? 0), valuePrefix, valueSuffix), 'Value']}
            />
            <Bar dataKey="value" radius={barRadius} barSize={20}>
              {data.map((entry, idx) => (
                <Cell
                  key={`${entry.name}-${idx}`}
                  fill={entry.value < 0 ? '#EF4444' : idx % 2 === 0 ? '#6366F1' : '#06B6D4'}
                  fillOpacity={entry.value < 0 ? 0.9 : idx < 2 ? 1 : idx < 4 ? 0.88 : 0.78}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (type === 'line') {
    const gradientId = `area-grad-${lineColor.replace(/[^a-zA-Z0-9]/g, '')}`;
    return (
      <div className="w-full min-w-0 overflow-hidden" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 10, right: 14, left: 2, bottom: 6 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={lineColor} stopOpacity={showArea ? 0.22 : 0} />
                <stop offset="95%" stopColor={lineColor} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="var(--dp-grid-line)" strokeDasharray="3 3" />
            <XAxis
              dataKey="name"
              interval="preserveStartEnd"
              minTickGap={14}
              tickMargin={8}
              tick={{ fill: 'var(--dp-axis-text)', fontSize: 11 }}
              axisLine={{ stroke: 'var(--dp-grid-line)' }}
              tickLine={false}
            />
            <YAxis
              width={58}
              tickMargin={6}
              tick={{ fill: 'var(--dp-axis-text)', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => formatTick(Number(v), valuePrefix, valueSuffix)}
            />
            <Tooltip
              contentStyle={{ ...tooltipStyle, padding: '8px 12px' }}
              itemStyle={{ color: 'var(--dp-on-surface)', fontWeight: 500 }}
              labelStyle={{ color: 'var(--dp-on-surface-muted)', marginBottom: 2 }}
              formatter={(val) => [
                formatTooltipValue(Number(val ?? 0), valuePrefix, valueSuffix),
                resolvedTooltipName,
              ]}
            />
            <Area
              type="monotone"
              dataKey="value"
              stroke={lineColor}
              strokeWidth={2.5}
              fill={`url(#${gradientId})`}
              dot={{ r: 3, fill: 'var(--dp-background)', stroke: lineColor, strokeWidth: 2 }}
              activeDot={{ r: 5, fill: lineColor, stroke: 'var(--dp-surface)', strokeWidth: 2 }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (type === 'scatter') {
    const scatterPoints = data.map((d) => ({
      name: d.name,
      x: d.value,
      y: d.secondary ?? 0,
    }));
    return (
      <div className="w-full" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <ScatterChart margin={{ top: 10, right: 16, left: 4, bottom: 16 }}>
            <CartesianGrid stroke="var(--dp-grid-line)" strokeDasharray="3 3" />
            <XAxis
              type="number"
              dataKey="x"
              name={xLabel}
              tick={{ fill: 'var(--dp-axis-text)', fontSize: 11 }}
              axisLine={{ stroke: 'var(--dp-grid-line)' }}
              tickLine={false}
              tickFormatter={(v) => formatTick(Number(v), valuePrefix, valueSuffix)}
              label={{ value: xLabel, position: 'insideBottom', offset: -8, fill: 'var(--dp-axis-text)', fontSize: 11 }}
            />
            <YAxis
              type="number"
              dataKey="y"
              name={yLabel}
              width={56}
              tick={{ fill: 'var(--dp-axis-text)', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              tickFormatter={(v) => formatTick(Number(v))}
            />
            <ZAxis range={[44, 44]} />
            <Tooltip
              cursor={{ strokeDasharray: '3 3', stroke: 'var(--dp-border)' }}
              contentStyle={tooltipStyle}
              itemStyle={{ color: 'var(--dp-on-surface)' }}
              formatter={(val, name) => [Number(val ?? 0).toLocaleString(), String(name)]}
              labelFormatter={(_label, payload) => {
                const pt = payload?.[0]?.payload as { name?: string } | undefined;
                return pt?.name ?? '';
              }}
            />
            <Scatter name="Observations" data={scatterPoints} fill="#06B6D4" fillOpacity={0.85} />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (type === 'histogram') {
    return (
      <div className="w-full" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barCategoryGap={2} margin={{ top: 8, right: 12, left: 0, bottom: 12 }}>
            <CartesianGrid vertical={false} stroke="var(--dp-grid-line)" />
            <XAxis
              dataKey="name"
              tick={{ fill: 'var(--dp-axis-text)', fontSize: 10 }}
              axisLine={{ stroke: 'var(--dp-grid-line)' }}
              tickLine={false}
              interval={0}
              label={
                xLabel && xLabel !== 'X'
                  ? { value: xLabel, position: 'insideBottom', offset: -8, fill: 'var(--dp-axis-text)', fontSize: 11 }
                  : undefined
              }
            />
            <YAxis
              width={40}
              allowDecimals={false}
              tick={{ fill: 'var(--dp-axis-text)', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              cursor={{ fill: 'var(--dp-surface-secondary)', opacity: 0.45 }}
              contentStyle={tooltipStyle}
              itemStyle={{ color: 'var(--dp-on-surface)' }}
              formatter={(val) => [`${Number(val ?? 0).toLocaleString()} rows`, 'Count']}
            />
            <Bar dataKey="value" fill="#6366F1" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  const hasNegativeBar = data.some((d) => d.value < 0);
  const maxBarLabelLen = data.reduce((max, d) => Math.max(max, String(d.name ?? '').length), 0);
  const angleBarLabels = maxBarLabelLen > 12 || data.length > 5;
  const barEffectiveHeight = angleBarLabels ? Math.max(height, 260) : height;
  const verticalBarRadius: [number, number, number, number] = hasNegativeBar ? [3, 3, 3, 3] : [4, 4, 0, 0];

  return (
    <div className="w-full min-w-0 overflow-hidden" style={{ height: barEffectiveHeight }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          barCategoryGap="22%"
          margin={{ top: 10, right: 14, left: 2, bottom: angleBarLabels ? 24 : 6 }}
        >
          <CartesianGrid vertical={false} stroke="var(--dp-grid-line)" strokeDasharray="3 3" />
          <XAxis
            dataKey="name"
            interval={data.length <= 12 ? 0 : 'preserveStartEnd'}
            angle={angleBarLabels ? -28 : 0}
            textAnchor={angleBarLabels ? 'end' : 'middle'}
            height={angleBarLabels ? 62 : 30}
            tickMargin={8}
            tick={{ fill: 'var(--dp-axis-text)', fontSize: 11 }}
            axisLine={{ stroke: 'var(--dp-grid-line)' }}
            tickLine={false}
            tickFormatter={(v) => truncateAxisLabel(String(v), angleBarLabels ? 20 : 13)}
          />
          <YAxis
            width={58}
            tickMargin={6}
            tick={{ fill: 'var(--dp-axis-text)', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            tickFormatter={(v) => formatTick(Number(v), valuePrefix, valueSuffix)}
          />
          {hasNegativeBar && <ReferenceLine y={0} stroke="var(--dp-border)" strokeWidth={1.5} />}
          <Tooltip
            cursor={{ fill: 'var(--dp-surface-secondary)', opacity: 0.45 }}
            contentStyle={{ ...tooltipStyle, padding: '8px 12px' }}
            itemStyle={{ color: 'var(--dp-on-surface)', fontWeight: 500 }}
            labelStyle={{ color: 'var(--dp-on-surface-muted)', marginBottom: 2 }}
            labelFormatter={(label) => String(label ?? '')}
            formatter={(val) => [
              formatTooltipValue(Number(val ?? 0), valuePrefix, valueSuffix),
              resolvedTooltipName,
            ]}
          />
          <Bar dataKey="value" radius={verticalBarRadius} maxBarSize={46}>
            {data.map((entry, idx) => (
              <Cell
                key={`${entry.name}-${idx}`}
                fill={entry.value < 0 ? '#EF4444' : idx % 2 === 0 ? '#6366F1' : '#06B6D4'}
                fillOpacity={entry.value < 0 ? 0.9 : idx < 2 ? 1 : 0.82}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

type WeatherPoint = {
  windSpeedMps: number;
  windDirectionDeg: number;
  source: 'Open-Meteo';
  fetchedAt: string;
};

const weatherCache = new Map<string, WeatherPoint>();

function cacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(2)}:${lng.toFixed(2)}`;
}

export async function fetchWindFromOpenMeteo(lat: number, lng: number): Promise<WeatherPoint | null> {
  const key = cacheKey(lat, lng);
  const cached = weatherCache.get(key);
  if (cached) return cached;

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', lat.toFixed(5));
  url.searchParams.set('longitude', lng.toFixed(5));
  url.searchParams.set('current', 'wind_speed_10m,wind_direction_10m');
  url.searchParams.set('wind_speed_unit', 'ms');
  url.searchParams.set('timezone', 'auto');

  try {
    const response = await fetch(url.toString());
    if (!response.ok) return null;
    const json = await response.json();
    const current = json?.current;
    if (!current) return null;
    const windSpeedMps = Number(current.wind_speed_10m);
    const windDirectionDeg = Number(current.wind_direction_10m);
    if (!Number.isFinite(windSpeedMps) || !Number.isFinite(windDirectionDeg)) return null;
    const point: WeatherPoint = {
      windSpeedMps,
      windDirectionDeg,
      source: 'Open-Meteo',
      fetchedAt: new Date().toISOString()
    };
    weatherCache.set(key, point);
    return point;
  } catch (_err) {
    return null;
  }
}

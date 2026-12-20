import countryLocations from "../data/globe-locations.json";

export interface GlobeDestination {
	id: string;
	name: string;
	longitude: number;
	latitude: number;
	visits: { label: string; cities: string }[];
}

const normalize = (value: string) => value.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

// Locations too small for the 1:110m country labels, and representative cities
// for places in the current travel history. Coordinates are [longitude, latitude].
const cityLocations: Record<string, [number, number]> = {
	guam: [144.79, 13.44], saipan: [145.75, 15.18], singapore: [103.82, 1.35],
	hawaii: [-158, 21.48], oahu: [-158, 21.48], beijing: [116.41, 39.9],
	tianjin: [117.2, 39.12], bangkok: [100.5, 13.76], phuket: [98.39, 7.88],
	seoul: [126.98, 37.56], "da nang": [108.2, 16.05], "hoi an": [108.34, 15.88],
};

export function buildGlobeDestinations(visits: any[]): GlobeDestination[] {
	const locations = countryLocations as Record<string, number[]>;
	const destinations = new Map<string, GlobeDestination>();

	for (const visit of visits) {
		for (const place of Array.isArray(visit.data.places) ? visit.data.places : []) {
			if (typeof place.name !== "string") continue;
			const id = normalize(place.name);
			const cities = typeof place.cities === "string" ? place.cities : "";
			const city = cities.split(/[·,;/]/).map(normalize).find((name: string) => cityLocations[name]);
			const custom = [place.longitude, place.latitude];
			const coordinates = custom.every((value) => typeof value === "number" && Number.isFinite(value)) &&
				Math.abs(custom[0]) <= 180 && Math.abs(custom[1]) <= 90
				? custom : cityLocations[id] || (city ? cityLocations[city] : locations[id]);
			if (!coordinates) continue;
			const entry: GlobeDestination = destinations.get(id) || {
				id, name: place.name, longitude: coordinates[0], latitude: coordinates[1], visits: [],
			};
			entry.visits.push({ label: String(visit.data.label || visit.data.year || ""), cities });
			destinations.set(id, entry);
		}
	}
	return Array.from(destinations.values());
}

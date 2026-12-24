// Everything location-specific lives here. Edit this file to add a lake,
// swap a river gauge, or follow a different hatchery. Both the website and the
// morning scraper read it.

export const CONFIG = {
  siteName: "Joey's Kalama Fish Report",
  home: { name: 'Kalama, WA', lat: 46.0087, lon: -122.8446, timeZone: 'America/Los_Angeles' },

  // NOAA National Water Prediction Service gauge: observed stage + 7-day forecast.
  stage: { gauge: 'KLMW1', name: 'Columbia River at Kalama' },

  // USGS stream gauges. `normals: true` also pulls the long-term median for each
  // calendar day so charts can show "normal for this date".
  gauges: [
    {
      id: '14246900', key: 'columbia', name: 'Columbia River at Port Westward',
      short: 'Columbia', note: 'Closest USGS station on the Columbia, about 22 river miles below Kalama.',
      flowParam: '72137', normals: false,
    },
    {
      id: '14222500', key: 'eflewis', name: 'East Fork Lewis River near Heisson',
      short: 'East Fork Lewis', note: 'The Kalama River has no gauge of its own. The East Fork Lewis is the nearest undammed river and rises and drops with the same storms, so it is the usual stand-in.',
      flowParam: '00060', normals: true,
    },
    {
      id: '14220500', key: 'lewis', name: 'Lewis River at Ariel',
      short: 'Lewis (below Merwin)', note: 'Flow released from Merwin Dam.',
      flowParam: '00060', normals: true,
    },
    {
      id: '14243000', key: 'cowlitz', name: 'Cowlitz River at Castle Rock',
      short: 'Cowlitz', note: 'Main-stem Cowlitz below the Toutle.',
      flowParam: '00060', normals: true,
    },
  ],

  // NOAA tide prediction station.
  tides: { station: '9440357', name: 'Temco Kalama Terminal', tempStation: '9440422', tempName: 'Longview' },

  // Columbia Basin Research DART project code for the dam fish ladder counts.
  dam: { project: 'BON', name: 'Bonneville Dam' },

  // WDFW catchable trout plants (data.wa.gov). Names must match the dataset.
  stocking: {
    since: 2,  // years of history to keep
    lakes: [
      { id: 'KRESS LK (COWL)', name: 'Kress Lake', where: 'Kalama' },
      { id: 'HORSESHOE LK (COWL)', name: 'Horseshoe Lake', where: 'Woodland' },
      { id: 'LK SACAJAWEA (COWL)', name: 'Lake Sacajawea', where: 'Longview' },
      { id: 'MERRILL LK (COWL)', name: 'Merrill Lake', where: 'Cougar' },
      { id: 'SILVER LK (COWL)', name: 'Silver Lake', where: 'Castle Rock' },
      { id: 'LK MERWIN (COWL)', name: 'Lake Merwin', where: 'Ariel' },
      { id: 'BATTLE GROUND LK (CLAR)', name: 'Battle Ground Lake', where: 'Battle Ground' },
      { id: 'KLINELINE PD (CLAR)', name: 'Klineline Pond', where: 'Vancouver' },
    ],
  },

  // WDFW weekly hatchery escapement report. Facilities are matched by name.
  escapement: {
    indexUrl: 'https://wdfw.wa.gov/fishing/management/hatcheries/escapement',
    backfillMonths: 25,
    rivers: [
      { key: 'kalama', name: 'Kalama River', facilities: ['KALAMA FALLS HATCHERY', 'MODROW TRAP', 'FALLERT CR HATCHERY', 'FALLERT CREEK HATCHERY'] },
      { key: 'lewis', name: 'Lewis River', facilities: ['LEWIS RIVER HATCHERY', 'MERWIN DAM FCF', 'MERWIN HATCHERY', 'SPEELYAI HATCHERY'] },
      { key: 'cowlitz', name: 'Cowlitz & Toutle', facilities: ['COWLITZ SALMON HATCHERY', 'COWLITZ TROUT HATCHERY', 'NORTH TOUTLE HATCHERY'] },
      { key: 'washougal', name: 'Washougal River', facilities: ['WASHOUGAL HATCHERY', 'WASHOUGAL RIVER FISH WEIR', 'SKAMANIA HATCHERY'] },
    ],
  },

  // National Weather Service forecast grid for Kalama.
  weather: { office: 'PQR', gridX: 112, gridY: 127 },
};

import { allMoose, type Moose, type MooseWorld } from './moose';

export interface HuntQuota {
  adults: number;
  calves: number;
}

export const DEFAULT_QUOTA: HuntQuota = {
  adults: 1,
  calves: 2,
};

export interface HuntStatsInput {
  shotsFired: number;
  cleanKills: number;
  wounded: number;
  missed: number;
}

export interface HarvestCounts {
  adults: number;
  calves: number;
  cows: number;
  bulls: number;
  orphansRemaining: number;
  woundedRemaining: number;
}

export interface EthicalPenalty {
  labelFi: string;
  points: number;
}

export interface DaySummaryData {
  mapNameFi: string;
  weatherNameFi: string;
  startTimeSec: number;
  endTimeSec: number;
  quota: HuntQuota;
  harvested: HarvestCounts;
  adultQuotaFilled: boolean;
  calfQuotaFilled: boolean;
  quotaFilled: boolean;
  shotsFired: number;
  cleanKills: number;
  wounds: number;
  missed: number;
  ethicalScore: number;
  ethicalGrade: string;
  penalties: EthicalPenalty[];
  notesFi: string[];
}

export function computeHarvestCounts(world: MooseWorld): HarvestCounts {
  const all = allMoose(world);
  const adults = all.filter(
    (moose) => moose.isHarvested && (moose.role === 'COW' || moose.role === 'BULL')
  ).length;
  const calves = all.filter((moose) => moose.isHarvested && moose.role === 'CALF').length;
  const cows = all.filter((moose) => moose.isHarvested && moose.role === 'COW').length;
  const bulls = all.filter((moose) => moose.isHarvested && moose.role === 'BULL').length;
  const orphansRemaining = world.herds[0].cow.isHarvested
    ? world.herds[0].calves.filter((calf) => !calf.isHarvested).length
    : 0;
  const woundedRemaining = all.filter((moose) => moose.isWounded && !moose.isHarvested).length;

  return {
    adults,
    calves,
    cows,
    bulls,
    orphansRemaining,
    woundedRemaining,
  };
}

export function quotaAllowsMoose(
  world: MooseWorld,
  quota: HuntQuota,
  moose: Moose
): boolean {
  const counts = computeHarvestCounts(world);
  if (moose.role === 'CALF') {
    return counts.calves < quota.calves;
  }
  return counts.adults < quota.adults;
}

export function buildDaySummary(
  world: MooseWorld,
  stats: HuntStatsInput,
  quota: HuntQuota = DEFAULT_QUOTA
): DaySummaryData {
  const harvested = computeHarvestCounts(world);
  const adultQuotaFilled = harvested.adults >= quota.adults;
  const calfQuotaFilled = harvested.calves >= quota.calves;

  const penalties: EthicalPenalty[] = [];
  if (harvested.orphansRemaining > 0) {
    penalties.push({
      labelFi:
        harvested.orphansRemaining === 1
          ? 'Orpo vasa (1 × 30 p)'
          : `Orvot vasat (${harvested.orphansRemaining} × 30 p)`,
      points: harvested.orphansRemaining * 30,
    });
  }
  if (harvested.woundedRemaining > 0) {
    penalties.push({
      labelFi:
        harvested.woundedRemaining === 1
          ? 'Löytämätön haavakko (1 × 20 p)'
          : `Löytämättömät haavakot (${harvested.woundedRemaining} × 20 p)`,
      points: harvested.woundedRemaining * 20,
    });
  }

  const penaltyPoints = penalties.reduce((sum, penalty) => sum + penalty.points, 0);
  const ethicalScore = Math.max(0, 100 - penaltyPoints);
  const ethicalGrade =
    ethicalScore >= 90
      ? 'Erinomainen'
      : ethicalScore >= 75
      ? 'Hyvä'
      : ethicalScore >= 55
      ? 'Tyydyttävä'
      : 'Heikko';

  const notesFi: string[] = [];
  notesFi.push(
    adultQuotaFilled
      ? `Aikuiskiintiö täytetty (${harvested.adults}/${quota.adults}).`
      : `Aikuiskiintiö vajaa (${harvested.adults}/${quota.adults}).`
  );
  notesFi.push(
    calfQuotaFilled
      ? `Vasakiintiö täytetty (${harvested.calves}/${quota.calves}).`
      : `Vasat ${harvested.calves}/${quota.calves}.`
  );
  if (harvested.orphansRemaining === 1) {
    notesFi.push(
      '1 orpo vasa jäi metsään. Se olisi voinut yrittää kerätä samana päivänä.'
    );
  } else if (harvested.orphansRemaining > 1) {
    notesFi.push(
      `${harvested.orphansRemaining} orpoa vasaa jäi metsään. Ne olisi voinut yrittää kerätä samana päivänä.`
    );
  } else if (harvested.cows > 0) {
    notesFi.push('Lehmän vasat hoidettiin tai niitä ei ollut.');
  }
  if (harvested.woundedRemaining === 1) {
    notesFi.push('1 haavoittunut eläin jäi löytämättä. Seuranta olisi tärkeää.');
  } else if (harvested.woundedRemaining > 1) {
    notesFi.push(
      `${harvested.woundedRemaining} haavoittunutta eläintä jäi löytämättä. Seuranta olisi tärkeää.`
    );
  }
  if (stats.shotsFired === 0) {
    notesFi.push('Päivän aikana ei ammuttu yhtään laukausta.');
  }
  notesFi.push('Ampumalinjat tarkistettiin ennen jokaista laukausta.');

  return {
    mapNameFi: world.map.meta.name,
    weatherNameFi: 'Syksy',
    startTimeSec: world.startTimeSec,
    endTimeSec: world.timeSec,
    quota,
    harvested,
    adultQuotaFilled,
    calfQuotaFilled,
    quotaFilled: adultQuotaFilled && calfQuotaFilled,
    shotsFired: stats.shotsFired,
    cleanKills: stats.cleanKills,
    wounds: stats.wounded,
    missed: stats.missed,
    ethicalScore,
    ethicalGrade,
    penalties,
    notesFi,
  };
}

import { join } from 'node:path';
import { stat } from 'node:fs/promises';
import extensions from '../../../assets/nldft/extensions.json' with { type: 'json' };
import { parseKernel } from './kernel';
import { readLocalFile } from '../../documents/local-file';
import { analysisProjectRoot, loadAdsCatalog, loadModelCatalog } from './resources';

// G12 integration export at d9be1a5bdd08489d1d28b53833a6887fe5cc747e.
const referenceChecksums = {
  model001: '772A36A104036B0C60AD14E150E2B9D09BACD1D251A5E1BF82D191460DA85FFB',
  model002: '9F8906074781F4D0941152B83C6654BFD65C21039DDA41BF12B35415EB926007',
  model003: 'D5B8B984BEDA48CB50AC4E27F985794738DCB9B133A17C643CF70688A981B34B',
  model004: '28EFE437ACD4526E6E336F595F1F112586783501E05CA36CFE5798BADA9F9563',
  model102: '906083C27B37F61B18065A0ECA3186BD0C9708AB8B34823F6A947B41F540D68D',
  model202: '33946EA7958FB13A1200B61D75081A557CF405B297164491FAE1DE8A5A047762',
  modelQ001: '7CBADD63A5700708E2D7DAB10EEF428E728451E6641985B3D3AFA00D65990DFA',
  modelQ002: 'CC2EC600EB866B37C19BB5E2E598ED6C87DDECE9803D313813A0118D7F2AED37',
  modelQ003: 'EF22D710AFC2171E9E4032DAA414F981CCAB068EAC5F3CA81E3A8E59EABE9D3C',
  modelQ004: '148CA2E9FAD871076A9B6DC1E7880626C66ADD1233FB0944C18D42CE088ACF1C',
  modelQ005: 'E7CDC113C64925E5D037DBE9ED228A5E44EF2494FE0390C57D2089DA86F77CAE',
  modelQ006: '40C7692E94CD3FD5E11DE83632ED54C4171CCB97AE267D6B2E29FD5DF888FE6D',
  modelQ007: 'BEF55D9B5B7871556F81A5C8250EAADD605A0D64565148BDEF857E5257218F51',
  modelQ101: 'F24C44210F998741756D83A56205A406AAE7E2494BF237760B627CE097354F36',
  modelQ102: '1E74C20572CA6D3A060B49700E22650FE3C8CC3C834516CDC5AEA23B1F8030C4',
} as const;

const checksums = { ...extensions, ...referenceChecksums };
export type ModelId = keyof typeof checksums;
export type ReferenceModelId = keyof typeof referenceChecksums;
export const referenceModelIds = Object.freeze(
  Object.keys(referenceChecksums) as ReferenceModelId[],
);
export const modelIds = Object.freeze(Object.keys(checksums).sort() as ModelId[]);

type Catalog = Awaited<ReturnType<typeof loadModelCatalog>>;
type ModelInfo = ReturnType<typeof modelInfo>;
const metadata = new Map<ModelId, { path: string; stamp: string; info: ModelInfo }>();

// Cache only metadata. Calculation, inspection and deployment always verify file content.
export async function modelDirectory(
  projectRoot = analysisProjectRoot(),
  signal?: AbortSignal,
  filter: { gas?: string; temperatureK?: number; geometry?: number } = {},
) {
  const catalog = await loadModelCatalog(projectRoot);
  const entries: ModelInfo[] = [],
    unavailable: { modelId: ModelId; error: string }[] = [];
  for (const id of modelIds) {
    signal?.throwIfAborted();
    const config = catalog.entries.get(id);
    if (config && filter.gas && config.gas !== filter.gas) continue;
    const path = join(projectRoot, 'assets/nldft', `${id}.mod`);
    try {
      const s = await stat(path, { bigint: true });
      const stamp = `${s.size}:${s.mtimeNs}:${s.ctimeNs}:${s.ino}`;
      const cached = metadata.get(id);
      const info =
        cached?.path === path && cached.stamp === stamp
          ? cached.info
          : modelInfo(await readModel(id, projectRoot, catalog));
      metadata.set(id, { path, stamp, info });
      if (
        filter.temperatureK !== undefined &&
        Math.abs(info.temperatureK - filter.temperatureK) > 1
      )
        continue;
      if (filter.geometry !== undefined && filter.geometry !== info.geometryCode) continue;
      entries.push(info);
    } catch (error) {
      metadata.delete(id);
      unavailable.push({
        modelId: id,
        error:
          (error as NodeJS.ErrnoException).code === 'ENOENT'
            ? '模型文件缺失'
            : '模型文件读取或校验失败',
      });
    }
  }
  return { entries, unavailable };
}

export async function loadModel(modelId: ModelId, projectRoot = analysisProjectRoot()) {
  return readModel(modelId, projectRoot, await loadModelCatalog(projectRoot));
}
async function readModel(modelId: ModelId, projectRoot: string, catalog: Catalog) {
  if (!Object.hasOwn(checksums, modelId)) throw new Error(`未知的内置 NLDFT 模型：${modelId}`);
  const configuration = catalog.entries.get(modelId);
  if (!configuration) throw new Error(`RepCalcModel.xml 未配置模型：${modelId}`);
  const digest = checksums[modelId].toLowerCase();
  const file = join(projectRoot, 'assets/nldft', `${modelId}.mod`);
  const kernel = parseKernel(await readLocalFile(file, '.mod', 8 * 1024 * 1024), modelId);
  if (kernel.sha256 !== digest) throw new Error(`NLDFT 模型校验失败：${modelId}`);
  if (configuration.gas !== kernel.gas) throw new Error(`模型配置与模型核的气体不一致：${modelId}`);
  if (Object.hasOwn(extensions, modelId)) validateExtension(configuration, kernel);
  return { ...kernel, modelId, configuration, configurationSha256: catalog.sha256 };
}

export function validateExtension(
  config: { gas: string; geometry: string; label: string },
  kernel: ReturnType<typeof parseKernel>,
) {
  const identity = (label: string) =>
    label
      .toLowerCase()
      .replace(/cylind(?:er|rical|r\.)\s*(?:pores)?/g, 'cylinder')
      .replace(/zeolites?(?:\s+cylinder)?/g, 'zeolite')
      .replace(/\bads\b/g, '')
      .replace(/\W/g, '');
  if (identity(config.label) !== identity(kernel.label))
    throw new Error(`XML 与实体核描述不一致：${config.label} / ${kernel.label}`);
  const temp = /\(\s*([\d.]+)\s*K\s*\)/i.exec(config.label);
  if (
    !temp ||
    Number(temp[1]) !== kernel.temperatureK ||
    config.gas !== kernel.gas ||
    config.geometry !== kernel.geometry
  )
    throw new Error('模型气体、温度或孔形与 XML 不符。');
  if (kernel.geometryCodes?.some((c) => ![20000, 40000, 60000].includes(c)))
    throw new Error('混合孔核的几何系数无效。');
}

export async function verifyNldftAssets(projectRoot: string) {
  const catalog = await loadModelCatalog(projectRoot);
  for (const id of modelIds) await readModel(id, projectRoot, catalog);
  const profiles = await loadAdsCatalog(projectRoot);
  if (profiles.length !== 30) throw new Error('G12 吸附质物性资源不完整。');
}

export function modelInfo({
  modelId,
  repeatedWidthAngstrom,
  label,
  gas,
  temperatureK,
  branch,
  sha256,
  configuration,
  configurationSha256,
  widths,
  poreColumnCount,
  pressures,
  geometry,
  geometryCodes,
}: Awaited<ReturnType<typeof loadModel>>) {
  const externalSurfaceColumn = poreColumnCount < widths.length;
  return {
    modelId,
    origin: 'builtin',
    referenceValidated: true,
    referenceScope: 'G12 OPT synthetic isotherm',
    areaConvention: geometryCodes && geometryCodes[0] !== 20000 ? 'G12-transition-only' : 'kernel',
    ...(repeatedWidthAngstrom !== null && { repeatedWidthAngstrom }),
    label,
    gas,
    temperatureK,
    branch,
    sha256,
    configuration: { ...configuration, geometry, xmlGeometry: configuration.geometry },
    geometryCode:
      geometry === 'Complex' ? (3 as const) : geometry === 'Cylinder' ? (1 as const) : (0 as const),
    geometryTransitions:
      geometryCodes?.flatMap((factor, i) =>
        i === 0 || factor !== geometryCodes[i - 1] ? [{ fromAngstrom: widths[i], factor }] : [],
      ) ?? [],
    externalSurfaceColumn,
    configurationSha256,
    binCount: poreColumnCount,
    responseColumnCount: widths.length,
    poreWidthRangeAngstrom: [widths[0], widths.at(externalSurfaceColumn ? -2 : -1)],
    pressureRange: [pressures[0], pressures.at(-1)!],
  };
}

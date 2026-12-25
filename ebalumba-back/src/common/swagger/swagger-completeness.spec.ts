import type { INestApplication } from '@nestjs/common';
import type {
  OpenAPIObject,
  OperationObject,
  ParameterObject,
  ReferenceObject,
  SchemaObject,
} from '@nestjs/swagger';
import {
  API_TITLE,
  SWAGGER_TAG_DESCRIPTIONS,
  apiVersion,
} from './swagger.config';
import { buildApiDocument } from './testing/api-document.fixture';

type Schema = SchemaObject | ReferenceObject;

const HTTP_METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const;

interface Operation {
  id: string;
  operation: OperationObject;
}

function operationsOf(document: OpenAPIObject): Operation[] {
  return Object.entries(document.paths).flatMap(([path, item]) =>
    HTTP_METHODS.flatMap((method) => {
      const operation = item[method];
      return operation
        ? [{ id: `${method.toUpperCase()} ${path}`, operation }]
        : [];
    }),
  );
}

function isReference(schema: Schema | undefined): schema is ReferenceObject {
  return schema !== undefined && '$ref' in schema;
}

/** A schema that names a component, directly or as the items of an array. */
function namesComponent(schema: Schema | undefined): boolean {
  if (isReference(schema)) {
    return true;
  }
  return schema?.type === 'array' && isReference(schema.items);
}

/** `enum` written inline instead of a named enum component. */
function hasInlineEnum(schema: Schema | undefined): boolean {
  if (schema === undefined || isReference(schema)) {
    return false;
  }
  return schema.enum !== undefined || hasInlineEnum(schema.items);
}

function parametersOf(operation: OperationObject): ParameterObject[] {
  return (operation.parameters ?? []).filter(
    (parameter): parameter is ParameterObject => !('$ref' in parameter),
  );
}

function successResponses(operation: OperationObject) {
  return Object.entries(operation.responses).filter(([status]) =>
    status.startsWith('2'),
  );
}

describe('Swagger document completeness', () => {
  let app: INestApplication;
  let document: OpenAPIObject;
  let operations: Operation[];
  let schemas: Record<string, Schema>;

  beforeAll(async () => {
    ({ app, document } = await buildApiDocument());
    operations = operationsOf(document);
    schemas = document.components?.schemas ?? {};
  });

  afterAll(async () => {
    await app.close();
  });

  it('names the API and takes its version from package.json', () => {
    expect(document.info.title).toBe(API_TITLE);
    expect(document.info.version).toBe(apiVersion());
    expect(document.info.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(document.info.description).not.toMatch(/https?:\/\//);
  });

  it('documents every route of the application', () => {
    expect(operations.length).toBeGreaterThanOrEqual(25);
  });

  it('gives every operation a one-sentence summary and a tag', () => {
    const incomplete = operations
      .filter(
        ({ operation }) =>
          !operation.summary?.match(/^[A-Z][^]*\.$/) ||
          operation.summary.slice(0, -1).includes('. ') ||
          (operation.tags ?? []).length === 0,
      )
      .map(({ id }) => id);
    expect(incomplete).toEqual([]);
  });

  it('describes every tag in use and uses every described tag', () => {
    const used = new Set(
      operations.flatMap(({ operation }) => operation.tags ?? []),
    );
    const described = new Map(
      (document.tags ?? []).map((tag) => [tag.name, tag.description ?? '']),
    );
    expect([...used].filter((tag) => !described.get(tag))).toEqual([]);
    expect([...described.keys()].filter((tag) => !used.has(tag))).toEqual([]);
    expect([...described.keys()].sort()).toEqual(
      Object.keys(SWAGGER_TAG_DESCRIPTIONS).sort(),
    );
  });

  it('documents a success response with a named schema for every JSON answer', () => {
    const missing = operations.flatMap(({ id, operation }) => {
      const responses = successResponses(operation);
      if (responses.length === 0) {
        return [`${id}: no success response`];
      }
      return responses.flatMap(([status, response]) => {
        const content =
          response && 'content' in response ? response.content : undefined;
        if (!content || Object.keys(content).length === 0) {
          return [`${id} ${status}: no content`];
        }
        const json = content['application/json'];
        return json && !namesComponent(json.schema)
          ? [`${id} ${status}: inline JSON schema`]
          : [];
      });
    });
    expect(missing).toEqual([]);
  });

  it('documents request bodies with named schemas', () => {
    const inline = operations
      .filter(({ operation }) => {
        const body = operation.requestBody;
        if (!body || '$ref' in body) {
          return false;
        }
        return !namesComponent(body.content['application/json']?.schema);
      })
      .map(({ id }) => id);
    expect(inline).toEqual([]);
  });

  it('documents the 400 answer of every operation that validates input', () => {
    const missing = operations
      .filter(
        ({ operation }) =>
          (operation.requestBody !== undefined ||
            parametersOf(operation).some(
              (parameter) => parameter.in !== 'header',
            )) &&
          operation.responses['400'] === undefined,
      )
      .map(({ id }) => id);
    expect(missing).toEqual([]);
  });

  it('describes every parameter and names its enums', () => {
    const incomplete = operations.flatMap(({ id, operation }) =>
      parametersOf(operation)
        .filter(
          (parameter) =>
            !parameter.description || hasInlineEnum(parameter.schema),
        )
        .map((parameter) => `${id} ${parameter.in} ${parameter.name}`),
    );
    expect(incomplete).toEqual([]);
  });

  it('describes every schema property and names its enums', () => {
    const incomplete = Object.entries(schemas).flatMap(([name, schema]) => {
      if (isReference(schema)) {
        return [];
      }
      return Object.entries(schema.properties ?? {})
        .filter(
          ([, property]) =>
            !(property as SchemaObject).description || hasInlineEnum(property),
        )
        .map(([property]) => `${name}.${property}`);
    });
    expect(incomplete).toEqual([]);
  });

  it('has no object schema without properties', () => {
    const empty = Object.entries(schemas)
      .filter(
        ([, schema]) =>
          !isReference(schema) &&
          schema.enum === undefined &&
          Object.keys(schema.properties ?? {}).length === 0,
      )
      .map(([name]) => name);
    expect(empty).toEqual([]);
  });

  it('gives every documented property an example or a named schema', () => {
    const missing = Object.entries(schemas).flatMap(([name, schema]) => {
      if (isReference(schema)) {
        return [];
      }
      return Object.entries(schema.properties ?? {})
        .filter(([, property]) => {
          const value = property as SchemaObject & ReferenceObject;
          return (
            value.example === undefined &&
            !namesComponent(value) &&
            !value.allOf?.some(isReference)
          );
        })
        .map(([property]) => `${name}.${property}`);
    });
    expect(missing).toEqual([]);
  });
});

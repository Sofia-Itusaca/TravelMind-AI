// Las políticas de IAM exigen project=travelmind al crear y al borrar. Aquí se comprueba de dónde la recibe cada recurso.
// Origen: propiedad "tagging" de los esquemas públicos de CloudFormation, consultados el 2026-12-15.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const FROM_STACK = `EC2::VPC EC2::InternetGateway EC2::Subnet EC2::RouteTable EC2::SecurityGroup EC2::Volume EKS::Cluster EKS::Nodegroup
  EKS::Addon ElasticLoadBalancingV2::LoadBalancer ElasticLoadBalancingV2::TargetGroup ElasticLoadBalancingV2::Listener
  CloudFront::VpcOrigin CloudFront::Distribution S3::Bucket ECR::Repository Budgets::Budget`.split(/\s+/);
const EXPLICIT = ['EC2::LaunchTemplate'];
// Sin etiquetas propias: se autorizan por la del recurso al que pertenecen (VPC, tabla de rutas, grupo o cubo).
const UNTAGGABLE = ['EC2::VPCGatewayAttachment', 'EC2::Route', 'EC2::SubnetRouteTableAssociation', 'EC2::SecurityGroupIngress', 'S3::BucketPolicy'];

const read = (name) => readFileSync(new URL(`../deploy/aws/${name}.yaml`, import.meta.url), 'utf8');
const app = read('app');

test('se sabe cómo se etiqueta cada tipo de recurso de las plantillas', () => {
  const types = [app, read('base')].flatMap((t) => [...t.matchAll(/Type: AWS::(\w+::\w+)/g)].map((m) => m[1]));
  const known = new Set([...FROM_STACK, ...EXPLICIT, ...UNTAGGABLE]);
  assert.deepEqual([...new Set(types)].filter((t) => !known.has(t)), [], 'tipo nuevo: revisa si recibe las etiquetas de la pila');
});

test('la plantilla de lanzamiento se etiqueta a sí misma, a la instancia y a su disco', () => {
  const block = app.split('  NodeTemplate:')[1].split('  CniAddon:')[0];
  const [own, launched] = block.split('LaunchTemplateData:');
  const tagged = (text, type) => new RegExp(`ResourceType: ${type}, Tags: \\[.*\\{ Key: project, Value: travelmind \\}`).test(text);
  assert.ok(tagged(own, 'launch-template'));
  for (const type of ['instance', 'volume']) assert.ok(tagged(launched, type), type);
});

// Son etiquetas distintas: esta viaja en CreateNodegroup; las de NodeTemplate, en el lanzamiento de la instancia.
test('el grupo de nodos lleva su propia etiqueta', () => {
  const block = app.split('\n  Nodes:')[1].split('\n  DnsAddon:')[0];
  assert.match(block, /^ {6}Tags: \{ project: travelmind \}/m);
});

test('ninguna plantilla asigna otro valor a project', () => {
  for (const text of [app, read('base')])
    for (const [, value] of text.matchAll(/Key: project, Value: ([\w-]+)/g)) assert.equal(value, 'travelmind');
});

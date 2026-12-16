// Valida y simula las políticas de travelmind-deployer. Solo evalúa texto: no crea ni modifica nada en AWS.
// Uso: node deploy/aws/iam/comprobar.mjs [perfil]   (requiere un perfil con permiso de simulación)
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capture } from '../../../cli/lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROFILE = process.argv[2] ?? 'default';
const ACCOUNT = '111122223333'; // ficticia: no hace falta la real
const policies = ['red', 'plataforma'].map((name) =>
  JSON.stringify(JSON.parse(readFileSync(join(HERE, `travelmind-${name}.json`), 'utf8'))).replaceAll('__ACCOUNT_ID__', ACCOUNT),
);
const tmp = mkdtempSync(join(tmpdir(), 'travelmind-iam-'));
const aws = (input, ...args) => {
  const file = join(tmp, 'entrada.json');
  writeFileSync(file, JSON.stringify(input));
  const result = capture('aws', [...args, '--cli-input-json', `file://${file}`, '--region', 'us-east-1', '--profile', PROFILE, '--output', 'json']);
  if (result.code !== 0) throw new Error(result.err);
  return JSON.parse(result.out);
};

const arn = (service, resource, region = 'us-east-1', account = ACCOUNT) => `arn:aws:${service}:${region}:${account}:${resource}`;
const ec2 = (type) => arn('ec2', `${type}/x-1`);
const elb = (x) => arn('elasticloadbalancing', x);
const [LB, TG, LISTENER] = [elb('loadbalancer/net/travel-x/1'), elb('targetgroup/travel-x/1'), elb('listener/net/travel-x/1/2')];
const eks = (x) => arn('eks', x);
const role = (name) => arn('iam', `role/${name}`, '');
const stack = (name) => arn('cloudformation', `stack/${name}/1`);
const cf = (x) => arn('cloudfront', x, '');
const BUCKET = 'arn:aws:s3:::travelmind-base-backups-1';

const REGION = { 'aws:RequestedRegion': 'us-east-1' };
const NEW = { 'aws:RequestTag/project': 'travelmind' };
const OWN = { 'aws:ResourceTag/project': 'travelmind' };
const OTHER = { 'aws:ResourceTag/project': 'otro' };
const ACCT = { 'aws:ResourceAccount': ACCOUNT };
const passed = (service) => ({ 'iam:PassedToService': service });
const CREATE_CLUSTER = { ...REGION, ...NEW, 'eks:supportType': 'STANDARD' };
const CLUSTER_SG = { 'aws:ResourceTag/aws:eks:cluster-name': 'travelmind' };
const type = (name) => ({ 'ec2:InstanceType': name });

// [acciones, recurso, contexto]
const allowed = {
  'cloud start: pilas e imágenes': [
    ['cloudformation:DescribeStacks CreateChangeSet DescribeChangeSet ExecuteChangeSet DescribeStackEvents TagResource', stack('travelmind-app')],
    ['cloudformation:CreateChangeSet ExecuteChangeSet', stack('travelmind-base')],
    ['cloudformation:CreateChangeSet TagResource', stack('travelmind-app'), NEW],
    ['cloudformation:TagResource', arn('cloudformation', 'changeSet/awscli-cloudformation-package-deploy-1/1'), { ...NEW, 'cloudformation:CreateAction': 'CreateChangeSet' }],
    ['cloudformation:GetTemplateSummary', '*', REGION],
    ['ecr:GetAuthorizationToken', '*', REGION],
    ['ecr:CreateRepository TagResource PutLifecyclePolicy DescribeImages BatchCheckLayerAvailability InitiateLayerUpload UploadLayerPart CompleteLayerUpload PutImage BatchGetImage', arn('ecr', 'repository/travelmind/frontend')],
    ['s3:CreateBucket', BUCKET],
    ['s3:PutBucketVersioning PutEncryptionConfiguration PutLifecycleConfiguration PutBucketPublicAccessBlock PutBucketPolicy TagResource GetBucketPolicy GetAccelerateConfiguration', BUCKET, ACCT],
    ['budgets:ModifyBudget ViewBudget TagResource', arn('budgets', 'budget/travelmind', '')],
  ],
  'cloud start: red y nodo': [
    ['ec2:DescribeManagedPrefixLists DescribeVpcs DescribeSubnets DescribeSecurityGroups DescribeVpnGateways', '*', REGION],
    ...['Vpc vpc', 'Subnet subnet', 'InternetGateway internet-gateway', 'RouteTable route-table', 'SecurityGroup security-group', 'LaunchTemplate launch-template', 'Volume volume']
      .map((x) => x.split(' '))
      .flatMap(([action, kind]) => [
        [`ec2:Create${action}`, ec2(kind), NEW],
        ['ec2:CreateTags', ec2(kind), { ...NEW, 'ec2:CreateAction': `Create${action}` }],
      ]),
    ['ec2:CreateSubnet CreateRouteTable CreateSecurityGroup ModifyVpcAttribute AttachInternetGateway', ec2('vpc'), OWN],
    ['ec2:ModifySubnetAttribute AssociateRouteTable', ec2('subnet'), OWN],
    ['ec2:CreateRoute AssociateRouteTable', ec2('route-table'), OWN],
    ['ec2:AuthorizeSecurityGroupIngress AuthorizeSecurityGroupEgress RevokeSecurityGroupEgress', ec2('security-group'), OWN],
    ['ec2:AuthorizeSecurityGroupIngress', ec2('security-group'), CLUSTER_SG],
    ['ec2:CreateTags', ec2('instance'), { 'ec2:CreateAction': 'RunInstances', ...NEW }],
    ['ec2:CreateTags', ec2('volume'), { 'ec2:CreateAction': 'RunInstances', ...NEW }],
  ],
  'cloud start: clúster y entrada': [
    ['eks:CreateCluster', '*', CREATE_CLUSTER],
    ['eks:CreateAddon CreateAccessEntry CreatePodIdentityAssociation DescribeCluster TagResource', eks('cluster/travelmind')],
    ['eks:CreateNodegroup TagResource', eks('cluster/travelmind'), NEW],
    ['eks:TagResource', eks('nodegroup/travelmind/nodos/1'), NEW],
    ['eks:DescribeAddon TagResource', eks('addon/travelmind/vpc-cni/1')],
    ['eks:DescribeNodegroup TagResource', eks('nodegroup/travelmind/nodos/1')],
    ['iam:GetRole ListAttachedRolePolicies', role('travelmind-eks-node')],
    ['iam:PassRole', role('travelmind-eks-cluster'), passed('eks.amazonaws.com')],
    ['iam:PassRole', role('travelmind-eks-node'), passed('eks.amazonaws.com')],
    ['iam:PassRole', role('travelmind-ebs-csi'), passed('pods.eks.amazonaws.com')],
    ['iam:CreateServiceLinkedRole', role('aws-service-role/eks.amazonaws.com/AWSServiceRoleForAmazonEKS'), { 'iam:AWSServiceName': 'eks.amazonaws.com' }],
    ['elasticloadbalancing:CreateLoadBalancer', LB, NEW],
    ['elasticloadbalancing:CreateTargetGroup', TG, NEW],
    ['elasticloadbalancing:CreateListener', LB, { ...NEW, ...OWN }],
    ['elasticloadbalancing:AddTags', LISTENER, { 'elasticloadbalancing:CreateAction': 'CreateListener' }],
    ['elasticloadbalancing:ModifyLoadBalancerAttributes SetSecurityGroups', LB, OWN],
    ['elasticloadbalancing:ModifyTargetGroupAttributes', TG, OWN],
    ['autoscaling:AttachLoadBalancerTargetGroups', arn('autoscaling', 'autoScalingGroup:1:autoScalingGroupName/eks-nodos-1'), { 'aws:ResourceTag/eks:cluster-name': 'travelmind' }],
    ['cloudfront:CreateDistribution CreateVpcOrigin', '*', NEW],
    ['cloudfront:TagResource', cf('distribution/1'), NEW],
    ['cloudfront:TagResource', cf('vpcorigin/1'), NEW],
    ...[[LB, 'CreateLoadBalancer'], [TG, 'CreateTargetGroup']].map(([x, a]) => ['elasticloadbalancing:AddTags', x, { ...NEW, 'elasticloadbalancing:CreateAction': a }]),
    ['cloudfront:GetDistribution GetDistributionConfig ListTagsForResource', cf('distribution/1'), OWN],
    ['cloudfront:GetVpcOrigin', cf('vpcorigin/1'), OWN],
    ['s3:ListBucket', BUCKET, ACCT],
    ['s3:GetObject', `${BUCKET}/travelmind.dump`, ACCT],
  ],
  'cloud status y logs': [
    ['cloudformation:DescribeStacks', stack('travelmind-app')],
    ['eks:DescribeCluster', eks('cluster/travelmind')],
  ],
  'cloud stop': [
    ['s3:PutObject GetObject', `${BUCKET}/travelmind.dump`, ACCT],
    ['cloudformation:DeleteStack DescribeStackEvents', stack('travelmind-app')],
    ['cloudfront:UpdateDistribution DeleteDistribution', cf('distribution/1'), OWN],
    ['cloudfront:DeleteVpcOrigin', cf('vpcorigin/1'), OWN],
    ['elasticloadbalancing:DeleteLoadBalancer', LB, OWN],
    ['elasticloadbalancing:DeleteTargetGroup', TG, OWN],
    ['elasticloadbalancing:DeleteListener', LISTENER, OWN],
    ['eks:DeleteCluster', eks('cluster/travelmind')],
    ['eks:DeleteNodegroup', eks('nodegroup/travelmind/nodos/1')],
    ['eks:DeleteAddon', eks('addon/travelmind/coredns/1')],
    ['eks:DeletePodIdentityAssociation', eks('podidentityassociation/travelmind/a-1')],
    ['ec2:DeleteVpc DetachInternetGateway', ec2('vpc'), OWN],
    ...['Subnet subnet', 'InternetGateway internet-gateway', 'RouteTable route-table', 'SecurityGroup security-group', 'LaunchTemplate launch-template', 'Volume volume']
      .map((x) => x.split(' '))
      .map(([action, kind]) => [`ec2:Delete${action}`, ec2(kind), OWN]),
    ['ec2:DeleteRoute DisassociateRouteTable', ec2('route-table'), OWN],
    ['ec2:RevokeSecurityGroupIngress', ec2('security-group'), CLUSTER_SG],
    ['tag:GetResources ec2:DescribeInstances ec2:DescribeVolumes elasticloadbalancing:DescribeLoadBalancers', '*', REGION],
  ],
};
const denied = {
  'créditos y plan': [
    ['organizations:CreateOrganization AcceptHandshake', '*'],
    ['controltower:CreateLandingZone', '*'],
    ['sso:CreateInstance freetier:UpgradeAccountPlan', '*'],
  ],
  'escalada de privilegios': [
    ['iam:CreateAccessKey CreateLoginProfile AttachUserPolicy PutUserPolicy DeactivateMFADevice', arn('iam', 'user/travelmind-deployer', '')],
    ['iam:CreatePolicyVersion SetDefaultPolicyVersion', arn('iam', 'policy/travelmind-red', '')],
    ['iam:CreateRole UpdateAssumeRolePolicy AttachRolePolicy PutRolePolicy DeleteRole', role('travelmind-eks-node')],
    ['iam:UpdateAssumeRolePolicy PassRole sts:AssumeRole', role('otro'), passed('ec2.amazonaws.com')],
    ['iam:PassRole', role('travelmind-eks-node'), passed('lambda.amazonaws.com')],
    ['iam:PassRole', role('travelmind-eks-cluster'), passed('ec2.amazonaws.com')],
    ['iam:CreateServiceLinkedRole', role('aws-service-role/x/y'), { 'iam:AWSServiceName': 'organizations.amazonaws.com' }],
  ],
  'costo fuera de lo previsto': [
    ['ec2:RunInstances', arn('ec2', 'instance/x', 'eu-west-1'), { ...NEW, ...type('m7i-flex.large') }],
    ['ec2:CreateNatGateway AllocateAddress', '*', REGION],
    ['eks:CreateCluster', '*', { ...CREATE_CLUSTER, 'eks:supportType': 'EXTENDED' }],
    ['eks:CreateCluster', '*', { ...CREATE_CLUSTER, 'aws:RequestedRegion': 'eu-west-1' }],
    ['eks:UpdateClusterConfig UpdateClusterVersion CreateFargateProfile', eks('cluster/travelmind')],
    ['rds:CreateDBInstance', '*', REGION],
  ],
  'recursos de otros proyectos': [
    ...['vpc', 'subnet', 'volume', 'security-group', 'launch-template'].map((x) => [`ec2:Create${{ vpc: 'Vpc', subnet: 'Subnet', volume: 'Volume', 'security-group': 'SecurityGroup', 'launch-template': 'LaunchTemplate' }[x]}`, ec2(x)]),
    ['ec2:CreateSubnet CreateSecurityGroup DeleteVpc', ec2('vpc'), { ...NEW, ...OTHER }],
    ['ec2:DeleteVolume', ec2('volume'), OTHER],
    ['ec2:CreateTags', ec2('vpc'), NEW],
    ['ec2:AuthorizeSecurityGroupIngress', ec2('security-group'), OTHER],
    ['elasticloadbalancing:CreateLoadBalancer', LB],
    ['elasticloadbalancing:DeleteLoadBalancer AddTags', LB, { ...NEW, ...OTHER }],
    ['autoscaling:AttachLoadBalancerTargetGroups', arn('autoscaling', 'autoScalingGroup:1:autoScalingGroupName/eks-otro'), { 'aws:ResourceTag/eks:cluster-name': 'otro' }],
    ['cloudfront:CreateDistribution', '*'],
    ['cloudfront:UpdateDistribution DeleteDistribution GetDistributionConfig TagResource', cf('distribution/2'), { ...NEW, ...OTHER }],
    ['eks:DeleteCluster DescribeCluster', eks('cluster/otro')],
    ['ecr:PutImage DeleteRepository', arn('ecr', 'repository/otro')],
    ['cloudformation:DeleteStack', stack('otra')],
    ['s3:GetObject ListBucket', 'arn:aws:s3:::otro', ACCT],
    ['s3:GetObject PutObject', `${BUCKET}/travelmind.dump`, { 'aws:ResourceAccount': '999999999999' }],
    ['s3:GetObject', `${BUCKET}/otro-archivo`, ACCT],
  ],
  // Lo que ocurriría si `cloud start` no etiquetara la pila, o lo hiciera con la sintaxis de create-stack.
  'crear sin la etiqueta de la pila': [{}, { 'aws:RequestTag/Key': 'project,Value=travelmind' }].flatMap((tags) => [
    ...['Vpc vpc', 'Subnet subnet', 'InternetGateway internet-gateway', 'RouteTable route-table', 'SecurityGroup security-group', 'LaunchTemplate launch-template', 'Volume volume']
      .map((x) => x.split(' '))
      .map(([action, kind]) => [`ec2:Create${action}`, ec2(kind), tags]),
    ['eks:CreateCluster', '*', { ...REGION, 'eks:supportType': 'STANDARD', ...tags }],
    ['eks:CreateNodegroup', eks('cluster/travelmind'), tags],
    ['elasticloadbalancing:CreateLoadBalancer', LB, tags],
    ['elasticloadbalancing:CreateTargetGroup', TG, tags],
    ['elasticloadbalancing:CreateListener', LB, { ...OWN, ...tags }],
    ['cloudfront:CreateDistribution CreateVpcOrigin', '*', tags],
  ]),
  // Un recurso que hubiera perdido la etiqueta no se podría apagar: por eso nadie puede quitarla.
  'borrar un recurso sin etiqueta': [
    ...['Vpc vpc', 'Subnet subnet', 'InternetGateway internet-gateway', 'RouteTable route-table', 'SecurityGroup security-group', 'LaunchTemplate launch-template', 'Volume volume']
      .map((x) => x.split(' '))
      .map(([action, kind]) => [`ec2:Delete${action}`, ec2(kind)]),
    ['elasticloadbalancing:DeleteLoadBalancer', LB],
    ['elasticloadbalancing:DeleteTargetGroup', TG],
    ['cloudfront:DeleteDistribution', cf('distribution/1')],
  ],
  'quitar etiquetas': [
    // No se concede ninguna: ni las normales, porque crear y borrar no lo necesitan.
    ...[['project'], ['Name'], ['Name', 'project']].flatMap((keys) =>
      ['volume', 'vpc', 'launch-template'].map((x) => ['ec2:DeleteTags', ec2(x), { ...OWN, 'aws:TagKeys': keys }]),
    ),
    ['ec2:DeleteTags', ec2('volume'), OWN], // sin indicar claves, la API las borra todas
    ['ec2:DeleteTags', ec2('volume'), { ...OTHER, 'aws:TagKeys': ['Name'] }],
    ['ec2:DeleteTags', ec2('volume'), { ...OTHER, 'aws:TagKeys': ['project'] }],
    ['elasticloadbalancing:RemoveTags', LB, { ...OWN, 'aws:TagKeys': ['project'] }],
    ['cloudfront:UntagResource', cf('distribution/1'), { ...OWN, 'aws:TagKeys': ['project'] }],
    ['eks:UntagResource', eks('cluster/travelmind'), { ...OWN, 'aws:TagKeys': ['project'] }],
    ['ecr:UntagResource', arn('ecr', 'repository/travelmind/frontend'), { 'aws:TagKeys': ['project'] }],
    ['s3:UntagResource', BUCKET, { ...ACCT, 'aws:TagKeys': ['project'] }],
    ['tag:UntagResources autoscaling:DeleteTags', '*', REGION],
  ],
  'cambiar la etiqueta project': [
    ['ec2:CreateTags', ec2('volume'), { ...OWN, 'aws:RequestTag/project': 'otro' }],
    ['ec2:CreateTags', ec2('volume'), { ...OWN, ...NEW }], // fuera de una creación no se etiqueta nada
    ['ec2:CreateVolume', ec2('volume'), { 'aws:RequestTag/project': 'otro' }],
    ['ec2:CreateTags', ec2('instance'), { 'ec2:CreateAction': 'RunInstances', 'aws:RequestTag/project': 'otro' }],
    ['elasticloadbalancing:AddTags', LB, { ...OWN, 'aws:RequestTag/project': 'otro' }],
    ['elasticloadbalancing:AddTags', LB, { ...OWN, ...NEW }],
    ['elasticloadbalancing:AddTags', LB, { 'elasticloadbalancing:CreateAction': 'CreateLoadBalancer', 'aws:RequestTag/project': 'otro' }],
    ['cloudfront:TagResource', cf('distribution/1'), { ...OWN, 'aws:RequestTag/project': 'otro' }],
    ['eks:TagResource', eks('cluster/travelmind'), { ...OWN, 'aws:RequestTag/project': 'otro' }],
    ['ecr:TagResource', arn('ecr', 'repository/travelmind/frontend'), { 'aws:RequestTag/project': 'otro' }],
    ['s3:TagResource', BUCKET, { ...ACCT, 'aws:RequestTag/project': 'otro' }],
    ['budgets:TagResource', arn('budgets', 'budget/travelmind', ''), { 'aws:RequestTag/project': 'otro' }],
    ['cloudformation:CreateChangeSet TagResource', stack('travelmind-app'), { 'aws:RequestTag/project': 'otro' }],
    ['tag:TagResources autoscaling:CreateOrUpdateTags', '*', REGION],
  ],
  // Cada recurso se etiqueta solo al crearlo, con project, y nada más.
  'etiquetar fuera de lo previsto': [
    ...['instance', 'volume'].flatMap((x) => [
      ['ec2:CreateTags', ec2(x), { 'ec2:CreateAction': 'RunInstances' }],
      ['ec2:CreateTags', ec2(x), { ...OWN, ...NEW }],
    ]),
    ...['network-interface', 'spot-instances-request', 'snapshot'].map((x) => ['ec2:CreateTags', ec2(x), { ...NEW, 'ec2:CreateAction': 'RunInstances' }]),
    ['ec2:CreateTags', ec2('snapshot'), { ...NEW, 'ec2:CreateAction': 'CreateSnapshot' }],
    ['ec2:CreateTags', ec2('natgateway'), { ...NEW, 'ec2:CreateAction': 'CreateNatGateway' }],
    ['eks:CreateNodegroup', eks('cluster/otro'), NEW],
    ['eks:CreateNodegroup', eks('cluster/travelmind'), { 'aws:RequestTag/project': 'otro' }],
  ],
  'destrucción de respaldos': [['s3:DeleteObject DeleteObjectVersion', `${BUCKET}/travelmind.dump`, ACCT]],
};

// Peticiones completas: EC2 evalúa todos los recursos que intervienen y basta uno denegado para rechazarla.
const SG = ec2('security-group');
const RULE = ec2('security-group-rule');
const rule = (group, tags) => [[SG, { ...group, ...tags }], ...(tags ? [[RULE, tags]] : [])];
const pair = (a, b, other = OWN) => [[ec2(a), OWN], [ec2(b), other]]; // la regla solo se evalúa si se etiqueta
const launch = ({ tags = NEW, volumeTags = tags, size = 'm7i-flex.large', subnet = OWN, group = CLUSTER_SG } = {}) => [
  [ec2('instance'), { ...tags, ...type(size) }],
  [ec2('volume'), volumeTags],
  ...(subnet ? [[ec2('subnet'), subnet]] : []), // si se omite la subred, AWS no la evalúa y usa la red predeterminada
  [SG, group],
  [ec2('network-interface'), {}],
  [ec2('launch-template'), OWN],
  ['arn:aws:ec2:us-east-1::image/ami-1', {}],
];
const RULES = ['AuthorizeSecurityGroupIngress', 'AuthorizeSecurityGroupEgress'];
const CHANGES = [...RULES, 'RevokeSecurityGroupIngress', 'RevokeSecurityGroupEgress', 'UpdateSecurityGroupRuleDescriptionsIngress'];
const OTHER_CLUSTER = { 'aws:ResourceTag/aws:eks:cluster-name': 'otro' };
// [descripción, acciones, recursos, ¿permitida?]
const requests = [
  ['crear reglas en un grupo de TravelMind', RULES, rule(OWN), true],
  ['crear reglas etiquetadas en un grupo de TravelMind', RULES, rule(OWN, NEW), true],
  ...RULES.map((a) => [`etiquetar la regla creada con ${a}`, ['CreateTags'], [[RULE, { ...NEW, 'ec2:CreateAction': a }]], true]),
  ['etiquetar una regla existente', ['CreateTags'], [[RULE, NEW]], false],
  ['unir y separar la VPC y su puerta de enlace', ['AttachInternetGateway', 'DetachInternetGateway'], pair('vpc', 'internet-gateway'), true],
  ['unir la VPC a una puerta de enlace ajena', ['AttachInternetGateway', 'DetachInternetGateway'], pair('vpc', 'internet-gateway', OTHER), false],
  ['asociar y separar subred y tabla de rutas', ['AssociateRouteTable', 'DisassociateRouteTable'], pair('subnet', 'route-table'), true],
  ['asociar una subred ajena', ['AssociateRouteTable', 'DisassociateRouteTable'], pair('route-table', 'subnet', OTHER), false],
  ['crear la regla del NodePort en el grupo del clúster', RULES.slice(0, 1), rule(CLUSTER_SG), true],
  ['cambiar reglas de un grupo de otro proyecto', CHANGES, rule(OTHER), false],
  ['cambiar reglas de un grupo sin etiquetas', CHANGES, rule({}), false],
  ['cambiar reglas de otro clúster', CHANGES, rule(OTHER_CLUSTER), false],
  ['crear reglas en un grupo ajeno, etiquetándolas como propias', RULES, rule(OTHER, NEW), false],
  ['crear reglas en un grupo propio con otra etiqueta project', RULES, rule(OWN, { 'aws:RequestTag/project': 'otro' }), false],
  ['modificar reglas existentes por su identificador', ['ModifySecurityGroupRules'], rule(OWN), false],
  ['lanzar el nodo en la red de TravelMind', ['RunInstances'], launch(), true],
  ['lanzar en una subred de otro proyecto', ['RunInstances'], launch({ subnet: OTHER, group: OTHER }), false],
  ['lanzar en una subred sin etiquetas', ['RunInstances'], launch({ subnet: {}, group: {} }), false],
  ['lanzar en la red predeterminada, omitiendo la subred', ['RunInstances'], launch({ subnet: null, group: {} }), false],
  ['lanzar con un grupo de seguridad ajeno', ['RunInstances'], launch({ group: OTHER }), false],
  ['lanzar en el clúster de otro proyecto', ['RunInstances'], launch({ group: OTHER_CLUSTER }), false],
  ['lanzar sin etiquetas', ['RunInstances'], launch({ tags: {} }), false],
  ['lanzar con otra etiqueta project', ['RunInstances'], launch({ tags: { 'aws:RequestTag/project': 'otro' } }), false],
  ['lanzar con el disco sin etiqueta', ['RunInstances'], launch({ volumeTags: {} }), false],
  ['lanzar otro tipo de instancia', ['RunInstances'], launch({ size: 'p5.48xlarge' }), false],
];

const size = (policy) => policy.replace(/\s/g, '').length; // AWS no cuenta los espacios en blanco
let failures = 0;
let total = 0;
const full = (text) => {
  let prefix;
  return text.split(' ').map((x) => (x.includes(':') ? ([prefix] = x.split(':'), x) : `${prefix}:${x}`));
};
const simulate = (actions, resource, context, documents = policies) => aws(
  {
    PolicyInputList: documents, ActionNames: actions, ResourceArns: [resource],
    ContextEntries: Object.entries(context).map(([ContextKeyName, v]) => ({ ContextKeyName, ContextKeyValues: [v].flat(), ContextKeyType: Array.isArray(v) ? 'stringList' : 'string' })),
  },
  'iam', 'simulate-custom-policy',
).EvaluationResults;
function check(groups, expected) {
  for (const [name, rows] of Object.entries(groups)) {
    let count = 0;
    for (const [actions, resource, context = {}] of rows) {
      for (const r of simulate(full(actions), resource, context)) {
        count++;
        if ((r.EvalDecision === 'allowed') !== expected) {
          failures++;
          console.log(`  INCORRECTO ${r.EvalActionName} ${resource} ${JSON.stringify(context)} -> ${r.EvalDecision}`);
        }
      }
    }
    total += count;
    console.log(`${expected ? 'Permitido' : 'Denegado '}  ${name}: ${count}`);
  }
}

function checkRequests() {
  console.log('\nPeticiones completas');
  for (const [name, actions, resources, expected] of requests) {
    const results = resources.map(([resource, context]) => [resource.split(':')[5].split('/')[0], simulate(actions.map((a) => `ec2:${a}`), resource, context)]);
    const wrong = actions.filter((_, i) => {
      const granted = results.every(([, r]) => r[i].EvalDecision === 'allowed');
      return granted !== expected;
    });
    const blockers = results.filter(([, r]) => r.some((x) => x.EvalDecision !== 'allowed')).map(([kind]) => kind);
    total += actions.length;
    failures += wrong.length;
    console.log(`${wrong.length ? '  INCORRECTO ' : ''}${expected ? 'Permitido' : 'Denegado '}  ${name}: ${actions.length}${blockers.length ? ` (por ${blockers.join(', ')})` : ''}`);
  }
}

/** Política del rol del controlador de discos, leída de roles.yaml para simular exactamente lo que se desplegará. */
function storagePolicy() {
  const text = readFileSync(join(HERE, '..', 'roles.yaml'), 'utf8').split('PolicyName: conectar-disco-de-travelmind')[1];
  const Statement = text.split('- Effect: Allow').slice(1).map((block) => {
    const condition = block.match(/StringEquals: \{ "([^"]+)": (\w+) \}/);
    return {
      Effect: 'Allow',
      Action: block.match(/ec2:[A-Z]\w+/g),
      Resource: [...block.matchAll(/"(\*|arn:[^"]+)"/g)].map((m) => m[1].replace('${AWS::Partition}', 'aws').replace('${AWS::AccountId}', ACCOUNT)),
      ...(condition && { Condition: { StringEquals: { [condition[1]]: condition[2] } } }),
    };
  });
  if (Statement.length !== 2 || !Statement[1].Condition || Statement[1].Resource.length !== 2) throw new Error('roles.yaml cambió: revisa storagePolicy().');
  return JSON.stringify({ Version: '2012-10-17', Statement });
}

function checkStorage() {
  const document = storagePolicy();
  const { findings } = aws({ policyType: 'IDENTITY_POLICY', policyDocument: document }, 'accessanalyzer', 'validate-policy');
  console.log(`\nRol del controlador de discos (Access Analyzer: ${findings.length} hallazgos)`);
  failures += findings.length;
  // Etiquetas que pone app.yaml: la plantilla del nodo a la instancia; las de la pila al disco.
  const node = { ...OWN, 'aws:ResourceTag/Name': 'travelmind-nodo', 'aws:ResourceTag/eks:cluster-name': 'travelmind' };
  const disk = { ...OWN, 'aws:ResourceTag/Name': 'travelmind-datos' };
  const move = ['ec2:AttachVolume', 'ec2:DetachVolume'];
  for (const [name, actions, resources, expected] of [
    ['conectar y separar el disco de TravelMind en su nodo', move, [['volume', disk], ['instance', node]], true],
    ['consultar discos e instancias', ['ec2:DescribeVolumes', 'ec2:DescribeInstances'], [['*', REGION]], true],
    ['conectar o separar un disco ajeno', move, [['volume', OTHER], ['instance', node]], false],
    ['conectar o separar un disco sin etiquetas', move, [['volume', {}], ['instance', node]], false],
    ['conectar el disco a una instancia ajena', move, [['volume', disk], ['instance', OTHER]], false],
    ['crear, borrar, copiar o modificar discos', ['ec2:CreateVolume', 'ec2:DeleteVolume', 'ec2:CopyVolumes', 'ec2:ModifyVolume', 'ec2:CreateSnapshot'], [['volume', disk]], false],
  ]) {
    const results = resources.map(([kind, context]) => simulate(actions, kind === '*' ? kind : ec2(kind), context, [document]));
    const wrong = actions.filter((_, i) => results.every((x) => x[i].EvalDecision === 'allowed') !== expected);
    total += actions.length;
    failures += wrong.length;
    console.log(`${wrong.length ? '  INCORRECTO ' : ''}${expected ? 'Permitido' : 'Denegado '}  ${name}: ${actions.length}`);
  }
}

/** Propuesta NO incluida en el alta: solo se adjuntaría si AWS demostrara que CloudFormation necesita ec2:DeleteTags. */
function checkProposal() {
  const document = JSON.stringify(JSON.parse(readFileSync(join(HERE, 'propuesta-quitar-etiquetas.json'), 'utf8'))).replaceAll('__ACCOUNT_ID__', ACCOUNT);
  const { findings } = aws({ policyType: 'IDENTITY_POLICY', policyDocument: document }, 'accessanalyzer', 'validate-policy');
  console.log(`\nPropuesta para ec2:DeleteTags, sin aplicar (Access Analyzer: ${findings.length} hallazgos)`);
  failures += findings.length;
  const via = { 'aws:CalledVia': ['cloudformation.amazonaws.com'] };
  const keys = (...k) => ({ 'aws:TagKeys': k });
  for (const [name, kind, context, expected] of [
    ['CloudFormation quita Name del disco', 'volume', { ...OWN, ...via, ...keys('Name') }, true],
    ['CloudFormation quita Name de la plantilla', 'launch-template', { ...OWN, ...via, ...keys('Name') }, true],
    ['CloudFormation quita project', 'volume', { ...OWN, ...via, ...keys('project') }, false],
    ['CloudFormation quita Name y project', 'volume', { ...OWN, ...via, ...keys('Name', 'project') }, false],
    ['CloudFormation quita todas, sin indicar claves', 'volume', { ...OWN, ...via }, false],
    ['el usuario quita Name directamente', 'volume', { ...OWN, ...keys('Name') }, false],
    ['CloudFormation toca un disco ajeno', 'volume', { ...OTHER, ...via, ...keys('Name') }, false],
    ['CloudFormation toca un disco sin etiquetas', 'volume', { ...via, ...keys('Name') }, false],
    ['CloudFormation toca otro tipo de recurso', 'vpc', { ...OWN, ...via, ...keys('Name') }, false],
  ]) {
    const [r] = simulate(['ec2:DeleteTags'], ec2(kind), context, [...policies, document]);
    const wrong = (r.EvalDecision === 'allowed') !== expected;
    total++;
    failures += wrong ? 1 : 0;
    console.log(`${wrong ? '  INCORRECTO ' : ''}${expected ? 'Permitido' : 'Denegado '}  ${name}`);
  }
}

try {
  for (const [i, name] of ['red', 'plataforma'].entries()) {
    const { findings } = aws({ policyType: 'IDENTITY_POLICY', policyDocument: policies[i] }, 'accessanalyzer', 'validate-policy');
    console.log(`Access Analyzer, ${name}: ${findings.length} hallazgos; ${size(policies[i])} de 6144 caracteres sin espacios`);
    for (const f of findings) console.log(`  ${f.findingType} ${f.issueCode}: ${f.findingDetails}`);
    failures += findings.length + (size(policies[i]) > 6144 ? 1 : 0);
  }
  // Revisión estática: ninguna sentencia que permita puede quitar etiquetas, sea cual sea su condición.
  const grants = policies.flatMap((p) => JSON.parse(p).Statement).filter((s) => s.Effect === 'Allow').flatMap((s) => s.Action);
  const removals = grants.filter((a) => /(DeleteTags|RemoveTags|Untag)/i.test(a) || /^(\*|(ec2|elasticloadbalancing|cloudfront|eks|tag|autoscaling):\*)$/.test(a));
  console.log(`Permisos para quitar etiquetas: ${removals.length}`);
  failures += removals.length;
  check(allowed, true);
  check(denied, false);
  checkRequests();
  checkStorage();
  checkProposal();
  console.log(`\n${total} decisiones simuladas, ${failures} problemas`);
} finally {
  rmSync(tmp, { recursive: true });
}
process.exit(failures ? 1 : 0);

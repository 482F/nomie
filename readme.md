nomie is knowledge management client (and server)

## dev

### install

```sh
yarn install --immutable
```

### add workspace

#### workspace/package.json

copy util/package.json and edit name

#### workspace/tsconfig.json

copy util/tsconfig.json

#### register to package.json

add to package.json .workspaces
and dependencies if workspace is library

#### register to tsconfig.json

add to tsconfig.json .references
